import {
  CheckCircle2,
  Database,
  FileSpreadsheet,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { GlossaryItem, SystemStats, TermFixItem } from '../types';

type SubTab = 'glossary' | 'termfixes' | 'cache';

export function GlossarySystemView() {
  const [subTab, setSubTab] = useState<SubTab>('glossary');

  // Glossary state
  const [glossaryQuery, setGlossaryQuery] = useState('');
  const [glossaryPage, setGlossaryPage] = useState(1);
  const [glossaryItems, setGlossaryItems] = useState<GlossaryItem[]>([]);
  const [glossaryTotal, setGlossaryTotal] = useState(0);
  const [indexedCuratedCount, setIndexedCuratedCount] = useState(0);
  const [loadingGlossary, setLoadingGlossary] = useState(false);

  const [newEn, setNewEn] = useState('');
  const [newVi, setNewVi] = useState('');
  const [newCat, setNewCat] = useState('Nhiễm khuẩn');

  // Term fixes state
  const [fixQuery, setFixQuery] = useState('');
  const [termFixes, setTermFixes] = useState<TermFixItem[]>([]);
  const [loadingFixes, setLoadingFixes] = useState(false);
  const [newWrong, setNewWrong] = useState('');
  const [newRight, setNewRight] = useState('');
  const [newNote, setNewNote] = useState('');

  // System & Cache state
  const [stats, setStats] = useState<SystemStats | null>(null);
  const [clearingCache, setClearingCache] = useState(false);
  const [uploadingCsv, setUploadingCsv] = useState<'glossary' | 'fixes' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Kiểm thử nhanh TextFix + Thuật ngữ
  const [testInput, setTestInput] = useState('Part III Infections: In\uFB02 ammatory response and septic shock');
  const [testResult, setTestResult] = useState<{
    cleanedSource: string;
    text: string;
    provider: string;
  } | null>(null);
  const [testingText, setTestingText] = useState(false);

  const glossaryFileRef = useRef<HTMLInputElement | null>(null);
  const fixesFileRef = useRef<HTMLInputElement | null>(null);

  const fetchGlossary = useCallback(async (q: string, page: number) => {
    setLoadingGlossary(true);
    try {
      const params = new URLSearchParams({ q, page: String(page), limit: '25' });
      const res = await fetch(`api/glossary?${params.toString()}`);
      const data = await res.json();
      setGlossaryItems(data.items ?? []);
      setGlossaryTotal(data.total ?? 0);
      setIndexedCuratedCount(data.indexedCuratedCount ?? 0);
    } finally {
      setLoadingGlossary(false);
    }
  }, []);

  const fetchTermFixes = useCallback(async (q: string) => {
    setLoadingFixes(true);
    try {
      const params = new URLSearchParams({ q });
      const res = await fetch(`api/term-fixes?${params.toString()}`);
      const data = await res.json();
      setTermFixes(data.items ?? []);
    } finally {
      setLoadingFixes(false);
    }
  }, []);

  const fetchStats = useCallback(async () => {
    const res = await fetch('api/system/stats');
    if (res.ok) {
      setStats(await res.json());
    }
  }, []);

  useEffect(() => {
    void fetchGlossary(glossaryQuery, glossaryPage);
  }, [glossaryQuery, glossaryPage, fetchGlossary]);

  useEffect(() => {
    void fetchTermFixes(fixQuery);
  }, [fixQuery, fetchTermFixes]);

  useEffect(() => {
    void fetchStats();
  }, [fetchStats]);

  const handleUploadCsv = async (type: 'glossary' | 'fixes', file: File) => {
    setNotice(null);
    setErrorMsg(null);
    setUploadingCsv(type);
    try {
      const form = new FormData();
      form.append('file', file);
      const endpoint = type === 'glossary' ? 'api/glossary/upload' : 'api/term-fixes/upload';
      const res = await fetch(endpoint, { method: 'POST', body: form });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Tải tệp CSV thất bại');

      if (type === 'glossary') {
        setNotice(
          `Đã nhập ${data.importedCount.toLocaleString('vi-VN')} thuật ngữ chuẩn (curated=YES) từ ${data.totalRows.toLocaleString('vi-VN')} dòng CSV.`
        );
        setGlossaryPage(1);
        await fetchGlossary(glossaryQuery, 1);
      } else {
        setNotice(
          `Đã nhập ${data.importedCount.toLocaleString('vi-VN')} quy tắc hậu kiểm từ term_fixes.csv.`
        );
        await fetchTermFixes(fixQuery);
      }
      await fetchStats();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Lỗi nhập CSV');
    } finally {
      setUploadingCsv(null);
    }
  };

  const handleAddGlossary = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEn.trim() || !newVi.trim()) return;
    setErrorMsg(null);
    const res = await fetch('api/glossary', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ en: newEn, vi: newVi, category: newCat }),
    });
    if (res.ok) {
      setNewEn('');
      setNewVi('');
      setNotice('Đã thêm thuật ngữ y khoa vào chỉ mục.');
      await fetchGlossary(glossaryQuery, 1);
      await fetchStats();
    }
  };

  const handleDeleteGlossary = async (id: number) => {
    await fetch(`api/glossary/${id}`, { method: 'DELETE' });
    await fetchGlossary(glossaryQuery, glossaryPage);
    await fetchStats();
  };

  const handleAddTermFix = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWrong.trim() || !newRight.trim()) return;
    setErrorMsg(null);
    const res = await fetch('api/term-fixes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ wrong: newWrong, right: newRight, note: newNote }),
    });
    if (res.ok) {
      setNewWrong('');
      setNewRight('');
      setNewNote('');
      setNotice('Đã thêm quy tắc hậu kiểm mới.');
      await fetchTermFixes(fixQuery);
      await fetchStats();
    }
  };

  const handleDeleteTermFix = async (id: number) => {
    await fetch(`api/term-fixes/${id}`, { method: 'DELETE' });
    await fetchTermFixes(fixQuery);
    await fetchStats();
  };

  const handleClearCache = async () => {
    setClearingCache(true);
    setNotice(null);
    try {
      const res = await fetch('api/system/cache', { method: 'DELETE' });
      const data = await res.json();
      if (res.ok) {
        setNotice(`Đã xóa ${data.deleted} bản ghi khỏi bộ nhớ đệm SQLite.`);
        await fetchStats();
      }
    } finally {
      setClearingCache(false);
    }
  };

  const handleResetCircuits = async () => {
    await fetch('api/system/providers/reset', { method: 'POST' });
    setNotice('Đã đặt lại trạng thái circuit-breaker cho Google và Microsoft Edge.');
    await fetchStats();
  };

  const handleTestPipeline = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testInput.trim()) return;
    setTestingText(true);
    try {
      const res = await fetch('api/system/test-text', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: testInput }),
      });
      if (res.ok) {
        setTestResult(await res.json());
        await fetchStats();
      }
    } finally {
      setTestingText(false);
    }
  };

  const totalGlossaryPages = Math.max(1, Math.ceil(glossaryTotal / 25));

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-4 border-b border-[#E5E0D8] dark:border-[#253230]">
        <div>
          <h1
            className="text-2xl md:text-3xl font-semibold tracking-tight text-[#172121] dark:text-[#EEF3F2]"
            style={{ fontFamily: 'var(--font-serif)', textWrap: 'balance' }}
          >
            Thuật ngữ Y khoa & Hệ thống
          </h1>
          <p className="mt-1 text-sm text-[#526363] dark:text-[#96A7A5]">
            Quản lý từ điển Anh–Việt (hỗ trợ tải nhanh 16.422+ dòng CSV), quy tắc hậu kiểm và bộ nhớ đệm SQLite.
          </p>
        </div>

        {/* Phân khu chức năng */}
        <div className="flex items-center gap-1 p-1 bg-[#EFECE5] dark:bg-[#1D2826] rounded-lg self-start md:self-auto">
          {(
            [
              { id: 'glossary', label: `Thuật ngữ (${indexedCuratedCount.toLocaleString('vi-VN')})` },
              { id: 'termfixes', label: `Term Fixes (${stats?.termFixesCount ?? termFixes.length})` },
              { id: 'cache', label: 'SQLite Cache & Nguồn' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                subTab === t.id
                  ? 'bg-[#0D5C5C] text-white'
                  : 'text-[#445454] dark:text-[#A4B6B4] hover:text-[#172121] dark:hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Khu vực tải lên 2 file CSV riêng biệt */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-xl bg-[#FFFFFF] dark:bg-[#161F1E] border border-[#E5E0D8] dark:border-[#253230] p-4 flex items-center justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-[#0D5C5C]/10 dark:bg-[#2FA3A3]/15 flex items-center justify-center text-[#0D5C5C] dark:text-[#4BB8B8] shrink-0">
              <FileSpreadsheet className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-[#172121] dark:text-[#EEF3F2]">
                Tải lên glossary_en_vi_full.csv
              </div>
              <p className="text-xs text-[#5C6B6B] dark:text-[#8EA09E] mt-0.5">
                Tự lọc <span className="font-mono">curated=YES</span>, lập chỉ mục theo từ đầu tiên để thay cụm dài nhất trước.
              </p>
            </div>
          </div>
          <input
            ref={glossaryFileRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleUploadCsv('glossary', f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            disabled={uploadingCsv !== null}
            onClick={() => glossaryFileRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#0D5C5C] hover:bg-[#0A4A4A] text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            {uploadingCsv === 'glossary' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Upload className="w-3.5 h-3.5" />
            )}
            Nạp CSV
          </button>
        </div>

        <div className="rounded-xl bg-[#FFFFFF] dark:bg-[#161F1E] border border-[#E5E0D8] dark:border-[#253230] p-4 flex items-center justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-[#B86B28]/12 dark:bg-[#B86B28]/20 flex items-center justify-center text-[#B86B28] dark:text-[#E59D59] shrink-0">
              <FileSpreadsheet className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-[#172121] dark:text-[#EEF3F2]">
                Tải lên term_fixes.csv
              </div>
              <p className="text-xs text-[#5C6B6B] dark:text-[#8EA09E] mt-0.5">
                Định dạng <span className="font-mono">wrong,right</span>, tự động sửa lỗi dịch máy tiếng Việt y khoa sau khi dịch.
              </p>
            </div>
          </div>
          <input
            ref={fixesFileRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleUploadCsv('fixes', f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            disabled={uploadingCsv !== null}
            onClick={() => fixesFileRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#B86B28] text-[#9A5519] dark:text-[#E59D59] hover:bg-[#B86B28]/10 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            {uploadingCsv === 'fixes' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Upload className="w-3.5 h-3.5" />
            )}
            Nạp CSV
          </button>
        </div>
      </div>

      {notice && (
        <div className="flex items-center gap-2.5 px-4 py-3 rounded-xl border border-[#0D5C5C]/30 bg-[#0D5C5C]/8 dark:bg-[#2FA3A3]/15 text-sm text-[#0D5C5C] dark:text-[#7CDADA]">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {errorMsg && (
        <div className="px-4 py-3 rounded-xl border border-red-300 dark:border-red-900/70 bg-red-50 dark:bg-red-950/30 text-sm text-red-700 dark:text-red-300">
          {errorMsg}
        </div>
      )}

      {/* TAB 1: THUẬT NGỮ Y KHOA (GLOSSARY) */}
      {subTab === 'glossary' && (
        <div className="rounded-xl bg-[#FFFFFF] dark:bg-[#161F1E] border border-[#E5E0D8] dark:border-[#253230] overflow-hidden">
          {/* Thêm thuật ngữ thủ công + Tìm kiếm */}
          <div className="p-4 border-b border-[#EFEBE3] dark:border-[#23302E] space-y-3">
            <form onSubmit={handleAddGlossary} className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
              <input
                type="text"
                value={newEn}
                onChange={(e) => setNewEn(e.target.value)}
                placeholder="Thuật ngữ tiếng Anh (vd: septic shock)"
                className="md:col-span-4 px-3 py-2 text-xs rounded-lg border border-[#DDD7CC] dark:border-[#2C3B39] bg-[#FBF9F5] dark:bg-[#0F1514] text-[#172121] dark:text-[#EEF3F2] focus:outline-none focus:ring-2 focus:ring-[#0D5C5C]/40"
              />
              <input
                type="text"
                value={newVi}
                onChange={(e) => setNewVi(e.target.value)}
                placeholder="Nghĩa tiếng Việt chuẩn (vd: sốc nhiễm khuẩn)"
                className="md:col-span-4 px-3 py-2 text-xs rounded-lg border border-[#DDD7CC] dark:border-[#2C3B39] bg-[#FBF9F5] dark:bg-[#0F1514] text-[#172121] dark:text-[#EEF3F2] focus:outline-none focus:ring-2 focus:ring-[#0D5C5C]/40"
              />
              <input
                type="text"
                value={newCat}
                onChange={(e) => setNewCat(e.target.value)}
                placeholder="Chuyên khoa"
                className="md:col-span-2 px-3 py-2 text-xs rounded-lg border border-[#DDD7CC] dark:border-[#2C3B39] bg-[#FBF9F5] dark:bg-[#0F1514] text-[#172121] dark:text-[#EEF3F2] focus:outline-none focus:ring-2 focus:ring-[#0D5C5C]/40"
              />
              <button
                type="submit"
                className="md:col-span-2 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#0D5C5C] hover:bg-[#0A4A4A] text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Thêm thuật ngữ
              </button>
            </form>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="relative flex-1 max-w-md">
                <Search className="w-4 h-4 text-[#788888] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={glossaryQuery}
                  onChange={(e) => {
                    setGlossaryQuery(e.target.value);
                    setGlossaryPage(1);
                  }}
                  placeholder="Tra cứu thuật ngữ Anh, Việt hoặc chuyên khoa…"
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-[#DDD7CC] dark:border-[#2C3B39] bg-[#FBF9F5] dark:bg-[#0F1514] text-[#172121] dark:text-[#EEF3F2] focus:outline-none focus:ring-2 focus:ring-[#0D5C5C]/40"
                />
              </div>
              <div className="text-xs font-mono tabular-nums text-[#5C6B6B] dark:text-[#8EA09E]">
                Hiển thị {glossaryItems.length} / {glossaryTotal.toLocaleString('vi-VN')} thuật ngữ
              </div>
            </div>
          </div>

          {/* Bảng thuật ngữ */}
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#EFEBE3] dark:border-[#23302E] bg-[#FAF7F2] dark:bg-[#121A19] text-xs font-semibold text-[#4D5E5E] dark:text-[#98AAA8]">
                  <th className="py-2.5 px-4">Tiếng Anh</th>
                  <th className="py-2.5 px-4">Tiếng Việt y khoa</th>
                  <th className="py-2.5 px-4">Chuyên khoa</th>
                  <th className="py-2.5 px-4 text-right w-16">Xóa</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFEBE3] dark:divide-[#23302E] text-sm">
                {loadingGlossary ? (
                  <tr>
                    <td colSpan={4} className="py-10 text-center text-xs text-[#647575]">
                      Đang tải dữ liệu thuật ngữ…
                    </td>
                  </tr>
                ) : glossaryItems.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-10 text-center text-xs text-[#647575]">
                      Không tìm thấy thuật ngữ phù hợp.
                    </td>
                  </tr>
                ) : (
                  glossaryItems.map((item) => (
                    <tr
                      key={item.id}
                      className="hover:bg-[#FAF7F2] dark:hover:bg-[#1B2524] transition-colors"
                    >
                      <td className="py-2.5 px-4 font-medium text-[#172121] dark:text-[#EEF3F2]">
                        {item.en}
                      </td>
                      <td className="py-2.5 px-4 text-[#0D5C5C] dark:text-[#5CD0D0] font-medium">
                        {item.vi}
                      </td>
                      <td className="py-2.5 px-4 text-xs text-[#5C6B6B] dark:text-[#8EA09E]">
                        {item.category}
                        {String(item.curated).toUpperCase() !== 'YES' && (
                          <span
                            className="ml-1.5 inline-block rounded px-1.5 py-0.5 text-[10px] font-medium bg-[#FFF4DC] text-[#8A5A00] dark:bg-[#3A2E14] dark:text-[#E8C27A]"
                            title="Thuật ngữ gợi ý, chưa áp dụng khi dịch. Thêm lại thuật ngữ này ở ô phía trên để chốt chuẩn và áp dụng."
                          >
                            gợi ý
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => void handleDeleteGlossary(item.id)}
                          aria-label={`Xóa thuật ngữ ${item.en}`}
                          className="p-1.5 rounded text-[#7D8C8C] hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Phân trang */}
          {totalGlossaryPages > 1 && (
            <div className="px-4 py-3 border-t border-[#EFEBE3] dark:border-[#23302E] flex items-center justify-between text-xs">
              <span className="font-mono tabular-nums text-[#5C6B6B] dark:text-[#8EA09E]">
                Trang {glossaryPage} / {totalGlossaryPages}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={glossaryPage <= 1}
                  onClick={() => setGlossaryPage((p) => Math.max(1, p - 1))}
                  className="px-3 py-1.5 rounded-md border border-[#DDD7CC] dark:border-[#2C3B39] text-[#2B3737] dark:text-[#D5DFDD] disabled:opacity-40 cursor-pointer"
                >
                  Trước
                </button>
                <button
                  type="button"
                  disabled={glossaryPage >= totalGlossaryPages}
                  onClick={() => setGlossaryPage((p) => Math.min(totalGlossaryPages, p + 1))}
                  className="px-3 py-1.5 rounded-md border border-[#DDD7CC] dark:border-[#2C3B39] text-[#2B3737] dark:text-[#D5DFDD] disabled:opacity-40 cursor-pointer"
                >
                  Sau
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: TERM FIXES */}
      {subTab === 'termfixes' && (
        <div className="rounded-xl bg-[#FFFFFF] dark:bg-[#161F1E] border border-[#E5E0D8] dark:border-[#253230] overflow-hidden">
          <div className="p-4 border-b border-[#EFEBE3] dark:border-[#23302E] space-y-3">
            <form onSubmit={handleAddTermFix} className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
              <input
                type="text"
                value={newWrong}
                onChange={(e) => setNewWrong(e.target.value)}
                placeholder="Cụm dịch máy sai (vd: tế bào máu trắng)"
                className="md:col-span-4 px-3 py-2 text-xs rounded-lg border border-[#DDD7CC] dark:border-[#2C3B39] bg-[#FBF9F5] dark:bg-[#0F1514] text-[#172121] dark:text-[#EEF3F2] focus:outline-none focus:ring-2 focus:ring-[#0D5C5C]/40"
              />
              <input
                type="text"
                value={newRight}
                onChange={(e) => setNewRight(e.target.value)}
                placeholder="Thay bằng cụm chuẩn (vd: bạch cầu)"
                className="md:col-span-4 px-3 py-2 text-xs rounded-lg border border-[#DDD7CC] dark:border-[#2C3B39] bg-[#FBF9F5] dark:bg-[#0F1514] text-[#172121] dark:text-[#EEF3F2] focus:outline-none focus:ring-2 focus:ring-[#0D5C5C]/40"
              />
              <input
                type="text"
                value={newNote}
                onChange={(e) => setNewNote(e.target.value)}
                placeholder="Ghi chú ngắn"
                className="md:col-span-2 px-3 py-2 text-xs rounded-lg border border-[#DDD7CC] dark:border-[#2C3B39] bg-[#FBF9F5] dark:bg-[#0F1514] text-[#172121] dark:text-[#EEF3F2] focus:outline-none focus:ring-2 focus:ring-[#0D5C5C]/40"
              />
              <button
                type="submit"
                className="md:col-span-2 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#0D5C5C] hover:bg-[#0A4A4A] text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Thêm quy tắc
              </button>
            </form>

            <div className="relative max-w-md">
              <Search className="w-4 h-4 text-[#788888] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={fixQuery}
                onChange={(e) => setFixQuery(e.target.value)}
                placeholder="Tìm quy tắc hậu kiểm…"
                className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-[#DDD7CC] dark:border-[#2C3B39] bg-[#FBF9F5] dark:bg-[#0F1514] text-[#172121] dark:text-[#EEF3F2] focus:outline-none focus:ring-2 focus:ring-[#0D5C5C]/40"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#EFEBE3] dark:border-[#23302E] bg-[#FAF7F2] dark:bg-[#121A19] text-xs font-semibold text-[#4D5E5E] dark:text-[#98AAA8]">
                  <th className="py-2.5 px-4">Cụm dịch sai (wrong)</th>
                  <th className="py-2.5 px-4">Cụm y khoa chuẩn (right)</th>
                  <th className="py-2.5 px-4">Ghi chú</th>
                  <th className="py-2.5 px-4 text-right w-16">Xóa</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFEBE3] dark:divide-[#23302E] text-sm">
                {loadingFixes ? (
                  <tr>
                    <td colSpan={4} className="py-10 text-center text-xs text-[#647575]">
                      Đang tải quy tắc hậu kiểm…
                    </td>
                  </tr>
                ) : (
                  termFixes.map((fix) => (
                    <tr
                      key={fix.id}
                      className="hover:bg-[#FAF7F2] dark:hover:bg-[#1B2524] transition-colors"
                    >
                      <td className="py-2.5 px-4 text-[#9A5519] dark:text-[#E59D59]">{fix.wrong}</td>
                      <td className="py-2.5 px-4 font-semibold text-[#0D5C5C] dark:text-[#5CD0D0]">
                        {fix.right}
                      </td>
                      <td className="py-2.5 px-4 text-xs text-[#5C6B6B] dark:text-[#8EA09E]">
                        {fix.note || '—'}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => void handleDeleteTermFix(fix.id)}
                          aria-label={`Xóa quy tắc ${fix.wrong}`}
                          className="p-1.5 rounded text-[#7D8C8C] hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: SQLITE CACHE & NGUỒN DỊCH MIỄN PHÍ */}
      {subTab === 'cache' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-6 rounded-xl bg-[#FFFFFF] dark:bg-[#161F1E] border border-[#E5E0D8] dark:border-[#253230] p-6 space-y-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Database className="w-5 h-5 text-[#0D5C5C] dark:text-[#4BB8B8]" />
                <h2 className="text-base font-semibold text-[#172121] dark:text-[#EEF3F2]">
                  Bộ nhớ đệm SQLite (TranslationCache)
                </h2>
              </div>
              <button
                type="button"
                disabled={clearingCache}
                onClick={handleClearCache}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-300 dark:border-red-900/70 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                {clearingCache ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                Xóa toàn bộ Cache
              </button>
            </div>

            <div className="grid grid-cols-3 gap-4 py-4 border-y border-[#EFEBE3] dark:border-[#23302E]">
              <div>
                <div className="text-xs text-[#5C6B6B] dark:text-[#8EA09E]">Đoạn đã lưu đệm</div>
                <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-[#172121] dark:text-[#EEF3F2]">
                  {(stats?.cache.totalEntries ?? 0).toLocaleString('vi-VN')}
                </div>
              </div>
              <div>
                <div className="text-xs text-[#5C6B6B] dark:text-[#8EA09E]">Lượt tái sử dụng</div>
                <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-[#0D5C5C] dark:text-[#4BB8B8]">
                  {(stats?.cache.totalHits ?? 0).toLocaleString('vi-VN')}
                </div>
              </div>
              <div>
                <div className="text-xs text-[#5C6B6B] dark:text-[#8EA09E]">Dung lượng CSDL</div>
                <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-[#172121] dark:text-[#EEF3F2]">
                  {formatBytes(stats?.cache.dbSizeBytes ?? 0)}
                </div>
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-[#172121] dark:text-[#EEF3F2]">
                  Chuỗi nguồn dịch miễn phí (Circuit-Breaker)
                </h3>
                <button
                  type="button"
                  onClick={handleResetCircuits}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#0D5C5C] dark:text-[#4BB8B8] hover:underline cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Đặt lại mạch
                </button>
              </div>

              <div className="divide-y divide-[#EFEBE3] dark:divide-[#23302E] text-xs">
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <div>
                    <div className="font-semibold text-[#172121] dark:text-[#EEF3F2]">
                      1. Google Translate miễn phí
                    </div>
                    <div className="text-[#647575] dark:text-[#899C9A] font-mono mt-0.5">
                      translate.googleapis.com · Đã gọi: {stats?.providers.google.totalCalls ?? 0}
                    </div>
                  </div>
                  <span
                    className={`font-semibold whitespace-nowrap ${
                      stats?.providers.google.available !== false
                        ? 'text-[#0D5C5C] dark:text-[#4BB8B8]'
                        : 'text-[#B86B28]'
                    }`}
                  >
                    {stats?.providers.google.available !== false
                      ? 'Sẵn sàng'
                      : `Tạm nghỉ (${stats?.providers.google.cooldownSeconds}s)`}
                  </span>
                </div>

                <div className="py-2.5 flex items-center justify-between gap-4">
                  <div>
                    <div className="font-semibold text-[#172121] dark:text-[#EEF3F2]">
                      2. Microsoft Edge Translate miễn phí
                    </div>
                    <div className="text-[#647575] dark:text-[#899C9A] font-mono mt-0.5">
                      edge.microsoft.com/translate/auth · Đã gọi: {stats?.providers.edge.totalCalls ?? 0}
                    </div>
                  </div>
                  <span
                    className={`font-semibold whitespace-nowrap ${
                      stats?.providers.edge.available !== false
                        ? 'text-[#0D5C5C] dark:text-[#4BB8B8]'
                        : 'text-[#B86B28]'
                    }`}
                  >
                    {stats?.providers.edge.available !== false
                      ? 'Sẵn sàng'
                      : `Tạm nghỉ (${stats?.providers.edge.cooldownSeconds}s)`}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Hộp thử nhanh quy trình TextFix + Glossary */}
          <div className="lg:col-span-6 rounded-xl bg-[#FFFFFF] dark:bg-[#161F1E] border border-[#E5E0D8] dark:border-[#253230] p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4.5 h-4.5 text-[#B86B28]" />
              <h2 className="text-base font-semibold text-[#172121] dark:text-[#EEF3F2]">
                Kiểm thử nhanh TextFix & Thuật ngữ
              </h2>
            </div>
            <p className="text-xs text-[#5C6B6B] dark:text-[#8EA09E]">
              Thử nhập câu tiếng Anh có lỗi chữ ghép PDF như <span className="font-mono">Inﬂ ammatory</span>, <span className="font-mono">Pref ace</span> hoặc <span className="font-mono">Part III Infections</span> để kiểm tra kết quả đầu ra.
            </p>
            <form onSubmit={handleTestPipeline} className="space-y-3">
              <textarea
                rows={3}
                value={testInput}
                onChange={(e) => setTestInput(e.target.value)}
                className="w-full p-3 text-sm rounded-lg border border-[#DDD7CC] dark:border-[#2C3B39] bg-[#FBF9F5] dark:bg-[#0F1514] text-[#172121] dark:text-[#EEF3F2] focus:outline-none focus:ring-2 focus:ring-[#0D5C5C]/40"
              />
              <button
                type="submit"
                disabled={testingText}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0D5C5C] hover:bg-[#0A4A4A] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {testingText && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Chạy kiểm thử dịch
              </button>
            </form>

            {testResult && (
              <div className="p-4 rounded-lg bg-[#FAF7F2] dark:bg-[#121A19] border border-[#E5E0D8] dark:border-[#253230] space-y-2 text-xs">
                <div>
                  <span className="text-[#647575] dark:text-[#899C9A]">Sau tiền xử lý TextFix: </span>
                  <span className="font-mono text-[#172121] dark:text-[#EEF3F2]">
                    {testResult.cleanedSource}
                  </span>
                </div>
                <div>
                  <span className="text-[#647575] dark:text-[#899C9A]">Bản dịch tiếng Việt: </span>
                  <span className="text-sm font-semibold text-[#0D5C5C] dark:text-[#4BB8B8]">
                    {testResult.text}
                  </span>
                </div>
                <div className="text-[#647575] dark:text-[#899C9A] font-mono">
                  Nguồn xử lý: {testResult.provider}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
