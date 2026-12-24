const fs = require('fs');
const path = require('path');

const DRIVE_ID_REGEX = /^[a-zA-Z0-9_-]{10,80}$/;
const TOKEN_CACHE = new Map();

function extractDriveInfo(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return { isDrive: false };
  const trimmed = rawUrl.trim();
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch (e) {
    return { isDrive: false };
  }

  const host = parsed.hostname.toLowerCase();
  let fileId = null;
  let docKind = null;

  if (host === 'drive.google.com' || host === 'drive.usercontent.google.com') {
    const fileMatch = parsed.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
    if (fileMatch) {
      fileId = fileMatch[1];
    } else if (parsed.searchParams.get('id')) {
      fileId = parsed.searchParams.get('id');
    } else {
      const altMatch = parsed.pathname.match(/\/d\/([a-zA-Z0-9_-]+)/);
      if (altMatch) fileId = altMatch[1];
    }
  } else if (host === 'docs.google.com') {
    const docMatch = parsed.pathname.match(/\/(document|presentation|spreadsheets)\/d\/([a-zA-Z0-9_-]+)/);
    if (docMatch) {
      docKind = docMatch[1];
      fileId = docMatch[2];
    }
  }

  if (!fileId || !DRIVE_ID_REGEX.test(fileId)) {
    return { isDrive: false };
  }

  if (docKind) {
    return {
      isDrive: true,
      fileId,
      docKind,
      viewUrl: `https://docs.google.com/${docKind}/d/${fileId}/view`,
      previewUrl: `https://docs.google.com/${docKind}/d/${fileId}/preview`,
      downloadUrl: `https://docs.google.com/${docKind}/d/${fileId}/export?format=pdf`,
      imageUrl: `https://drive.google.com/thumbnail?id=${fileId}&sz=w1600`
    };
  }

  return {
    isDrive: true,
    fileId,
    docKind: null,
    viewUrl: `https://drive.google.com/file/d/${fileId}/view`,
    previewUrl: `https://drive.google.com/file/d/${fileId}/preview`,
    downloadUrl: `https://drive.google.com/uc?export=download&id=${fileId}`,
    imageUrl: `https://drive.google.com/thumbnail?id=${fileId}&sz=w1600`
  };
}

function toDriveImageUrl(url) {
  const info = extractDriveInfo(url);
  return info.isDrive ? info.imageUrl : url;
}

async function getDriveConfig(db) {
  const rows = await db.prepare("SELECT key, value FROM settings WHERE key LIKE 'gdrive_%'").all();
  const map = {};
  rows.forEach(r => { map[r.key] = r.value; });

  return {
    clientId: (process.env.GOOGLE_CLIENT_ID || map.gdrive_client_id || '').trim(),
    clientSecret: (process.env.GOOGLE_CLIENT_SECRET || map.gdrive_client_secret || '').trim(),
    refreshToken: (process.env.GOOGLE_REFRESH_TOKEN || map.gdrive_refresh_token || '').trim(),
    folderId: (process.env.GOOGLE_DRIVE_FOLDER_ID || map.gdrive_folder_id || '').trim(),
    uploadImages: (process.env.GOOGLE_DRIVE_UPLOAD_IMAGES || map.gdrive_upload_images || '0') === '1',
    tokenUrl: (process.env.GOOGLE_OAUTH_TOKEN_URL || 'https://oauth2.googleapis.com/token').replace(/\/+$/, ''),
    apiBase: (process.env.GOOGLE_DRIVE_API_BASE || 'https://www.googleapis.com').replace(/\/+$/, '')
  };
}

async function isDriveDirectUploadReady(db) {
  const cfg = await getDriveConfig(db);
  return Boolean(cfg.clientId && cfg.clientSecret && cfg.refreshToken);
}

function buildGoogleOAuthUrl({ clientId, redirectUri, state }) {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'https://www.googleapis.com/auth/drive.file',
    access_type: 'offline',
    prompt: 'consent',
    state
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

async function exchangeCodeForTokens({ code, clientId, clientSecret, redirectUri, tokenUrl }) {
  const endpoint = (tokenUrl || process.env.GOOGLE_OAUTH_TOKEN_URL || 'https://oauth2.googleapis.com/token').replace(/\/+$/, '');
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code'
    }).toString()
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Google OAuth token exchange failed (${res.status}): ${text}`);
  }
  return res.json();
}

async function getAccessToken(cfg) {
  const cacheKey = `${cfg.clientId}:${cfg.refreshToken}:${cfg.tokenUrl}`;
  const cached = TOKEN_CACHE.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt - 60000) {
    return cached.accessToken;
  }

  const res = await fetch(cfg.tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      refresh_token: cfg.refreshToken,
      grant_type: 'refresh_token'
    }).toString()
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Google OAuth refresh failed (${res.status}): ${text}`);
  }

  const data = await res.json();
  if (!data.access_token) {
    throw new Error('Google OAuth did not return an access_token');
  }

  const expiresInMs = (Number(data.expires_in) || 3600) * 1000;
  TOKEN_CACHE.set(cacheKey, {
    accessToken: data.access_token,
    expiresAt: Date.now() + expiresInMs
  });
  return data.access_token;
}

const RESUMABLE_THRESHOLD = 5 * 1024 * 1024;

async function uploadFileToDrive(db, { localFilePath, fileName, mimeType, isPublic = true }) {
  const cfg = await getDriveConfig(db);
  if (!cfg.clientId || !cfg.clientSecret || !cfg.refreshToken) {
    throw new Error('Google Drive OAuth chưa được cấu hình đầy đủ.');
  }

  const accessToken = await getAccessToken(cfg);
  const metadata = { name: fileName || path.basename(localFilePath) };
  if (cfg.folderId) metadata.parents = [cfg.folderId];

  const mime = mimeType || 'application/octet-stream';
  const fileSize = fs.statSync(localFilePath).size;
  const fields = 'id,name,webViewLink,webContentLink';
  let uploadRes;

  if (fileSize > RESUMABLE_THRESHOLD) {
    const initRes = await fetch(
      `${cfg.apiBase}/upload/drive/v3/files?uploadType=resumable&fields=${fields}`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Type': mime,
          'X-Upload-Content-Length': String(fileSize)
        },
        body: JSON.stringify(metadata)
      }
    );
    if (!initRes.ok) {
      const text = await initRes.text();
      throw new Error(`Google Drive resumable init failed (${initRes.status}): ${text}`);
    }
    const sessionUrl = initRes.headers.get('location');
    if (!sessionUrl) throw new Error('Google Drive resumable init returned no session URL');
    uploadRes = await fetch(sessionUrl, {
      method: 'PUT',
      headers: { 'Content-Type': mime, 'Content-Length': String(fileSize) },
      body: fs.createReadStream(localFilePath),
      duplex: 'half'
    });
  } else {
    const boundary = '-------doctorblogdrive' + Date.now().toString(36);
    const fileBuffer = fs.readFileSync(localFilePath);
    const part1 = Buffer.from(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`
    );
    const part2Header = Buffer.from(`--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`);
    const closing = Buffer.from(`\r\n--${boundary}--`);
    const multipartBody = Buffer.concat([part1, part2Header, fileBuffer, closing]);
    uploadRes = await fetch(
      `${cfg.apiBase}/upload/drive/v3/files?uploadType=multipart&fields=${fields}`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': `multipart/related; boundary=${boundary}`
        },
        body: multipartBody
      }
    );
  }

  if (!uploadRes.ok) {
    const text = await uploadRes.text();
    throw new Error(`Google Drive upload failed (${uploadRes.status}): ${text}`);
  }

  const uploaded = await uploadRes.json();
  const fileId = uploaded.id;
  if (!fileId || !DRIVE_ID_REGEX.test(fileId)) {
    throw new Error('Google Drive upload returned invalid file id');
  }

  // Share only this uploaded file publicly as reader (scoped strictly to drive.file)
  if (isPublic !== false) {
    const permRes = await fetch(`${cfg.apiBase}/drive/v3/files/${fileId}/permissions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ role: 'reader', type: 'anyone' })
    });

    if (!permRes.ok) {
      const text = await permRes.text();
      throw new Error(`Google Drive permission update failed (${permRes.status}): ${text}`);
    }
  }

  return {
    fileId,
    viewUrl: uploaded.webViewLink || `https://drive.google.com/file/d/${fileId}/view`,
    previewUrl: `https://drive.google.com/file/d/${fileId}/preview`,
    downloadUrl: uploaded.webContentLink || `https://drive.google.com/uc?export=download&id=${fileId}`,
    imageUrl: `https://drive.google.com/thumbnail?id=${fileId}&sz=w1600`
  };
}

async function deleteFileFromDrive(db, fileId) {
  if (!fileId || !DRIVE_ID_REGEX.test(fileId)) return;
  const cfg = await getDriveConfig(db);
  if (!cfg.clientId || !cfg.clientSecret || !cfg.refreshToken) return;

  try {
    const accessToken = await getAccessToken(cfg);
    const res = await fetch(`${cfg.apiBase}/drive/v3/files/${fileId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    if (!res.ok && res.status !== 404) {
      const text = await res.text();
      console.warn(`Google Drive delete warning (${res.status}): ${text}`);
    }
  } catch (err) {
    console.warn('Google Drive delete error:', err.message);
  }
}

async function downloadFileFromDrive(db, fileId) {
  if (!fileId || !DRIVE_ID_REGEX.test(fileId)) {
    throw new Error('Google Drive fileId không hợp lệ.');
  }
  const cfg = await getDriveConfig(db);
  if (!cfg.clientId || !cfg.clientSecret || !cfg.refreshToken) {
    throw new Error('Google Drive OAuth chưa được cấu hình đầy đủ.');
  }
  const accessToken = await getAccessToken(cfg);
  const res = await fetch(`${cfg.apiBase}/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Google Drive download failed (${res.status}): ${text}`);
  }
  return res;
}

module.exports = {
  extractDriveInfo,
  toDriveImageUrl,
  getDriveConfig,
  isDriveDirectUploadReady,
  buildGoogleOAuthUrl,
  exchangeCodeForTokens,
  getAccessToken,
  uploadFileToDrive,
  downloadFileFromDrive,
  deleteFileFromDrive
};
