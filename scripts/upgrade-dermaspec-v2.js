// Script nâng cấp public/apps/dermaspec/index.html lên DermaSpec VN v2.0 (idempotent + kiểm tra cú pháp VM)
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const TARGET = path.join(__dirname, '..', 'public', 'apps', 'dermaspec', 'index.html');
let html = fs.readFileSync(TARGET, 'utf8');

if (html.includes('id="dermaspec-v2-styles"')) {
  console.log('✓ DermaSpec VN đã ở bản v2.0 (bỏ qua nâng cấp lặp).');
  process.exit(0);
}

const origImgCount = (html.match(/data:image\//g) || []).length;
console.log(`Số ảnh base64 ban đầu: ${origImgCount}`);

function replaceExact(src, target, replacement, label) {
  const first = src.indexOf(target);
  if (first === -1) throw new Error(`Không tìm thấy mốc [${label}]: ${target.slice(0, 80)}`);
  const second = src.indexOf(target, first + target.length);
  if (second !== -1) throw new Error(`Mốc [${label}] xuất hiện nhiều hơn 1 lần!`);
  return src.slice(0, first) + replacement + src.slice(first + target.length);
}

// 1. Cập nhật <title>, <meta name="description"> và chèn <style id="dermaspec-v2-styles">
html = replaceExact(
  html,
  '<title>DermaSpec VN — Bản Độc lập Ngoại tuyến (30 Bệnh Da & STI · 10 Bệnh Tóc · 12 Bệnh Móng)</title>',
  '<title>DermaSpec VN v2.0 — Phân tích Sang thương & Học cùng Gemini (76 Bệnh Da & STI · 10 Bệnh Tóc · 12 Bệnh Móng)</title>',
  'title'
);

html = replaceExact(
  html,
  'content="Phần mềm học tập và hỗ trợ đánh giá bệnh da liễu, bệnh lây truyền qua đường tình dục (STI), bệnh lý tóc và bệnh lý móng chạy 100% ngoại tuyến với 52 chuyên khảo bệnh học và 51 ảnh lâm sàng chuẩn tích hợp sẵn."',
  'content="Phần mềm học tập Da liễu, STI, Tóc & Móng với 98 chuyên khảo và 97 ảnh lâm sàng: phân tích sang thương trực tiếp từ ảnh (App Ngoại tuyến + AI Thị giác Gemini) và Học cùng Gemini phản biện Cả 2."',
  'meta-desc'
);

const V2_CSS = `
<style id="dermaspec-v2-styles">
.ds-v2-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:12px;padding-top:12px;border-top:1px solid #e2e8f0}
.ds-v2-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;padding:8px 12px;border-radius:8px;font-size:12px;font-weight:600;cursor:pointer;border:1px solid transparent;transition:all .15s;white-space:nowrap}
.ds-v2-btn:disabled{opacity:.55;cursor:not-allowed}
.ds-v2-btn-both{background:linear-gradient(135deg,#0f766e,#1d4ed8);color:#fff;box-shadow:0 2px 6px rgba(29,78,216,.2)}
.ds-v2-btn-both:hover:not(:disabled){filter:brightness(1.06)}
.ds-v2-btn-ai{background:#eff6ff;color:#1d4ed8;border-color:#bfdbfe}
.ds-v2-btn-ai:hover:not(:disabled){background:#dbeafe}
.ds-v2-btn-off{background:#ecfdf5;color:#047857;border-color:#a7f3d0}
.ds-v2-btn-off:hover:not(:disabled){background:#d1fae5}
.ds-v2-btn-ghost{background:#fff;color:#334155;border-color:#cbd5e1}
.ds-v2-btn-ghost:hover:not(:disabled){background:#f8fafc}
.ds-v2-card{background:#fff;border:1px solid #cbd5e1;border-radius:12px;padding:18px;margin-bottom:20px;box-shadow:0 1px 3px rgba(15,23,42,.05)}
.ds-v2-card-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;padding-bottom:12px;border-bottom:1px solid #e2e8f0;margin-bottom:14px}
.ds-v2-grid-2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
@media(max-width:768px){.ds-v2-grid-2{grid-template-columns:1fr}}
.ds-v2-col{background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:12px}
.ds-v2-col-ai{background:#f0f7ff;border-color:#bfdbfe}
.ds-v2-col-off{background:#f0fdf4;border-color:#bbf7d0}
.ds-v2-badge{display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600}
.ds-v2-badge-ok{background:#dcfce7;color:#166534}
.ds-v2-badge-diff{background:#fef3c7;color:#92400e}
.ds-v2-badge-info{background:#dbeafe;color:#1e40af}
.ds-v2-meter{height:6px;background:#e2e8f0;border-radius:999px;overflow:hidden;margin-top:4px}
.ds-v2-meter-fill{height:100%;border-radius:999px;background:#1d4ed8}
.ds-v2-input,.ds-v2-textarea{width:100%;box-sizing:border-box;padding:8px 10px;font-size:13px;border:1px solid #cbd5e1;border-radius:8px;background:#fff;color:#0f172a;outline:none}
.ds-v2-input:focus,.ds-v2-textarea:focus{border-color:#1d4ed8;box-shadow:0 0 0 2px rgba(29,78,216,.12)}
.ds-v2-key-masked{-webkit-text-security:disc}
.ds-v2-chat-box{max-height:280px;overflow-y:auto;display:flex;flex-direction:column;gap:8px;padding:10px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px}
.ds-v2-chat-msg{padding:8px 11px;border-radius:8px;font-size:12.5px;line-height:1.5;white-space:pre-wrap}
.ds-v2-chat-user{align-self:flex-end;background:#1d4ed8;color:#fff;max-width:85%}
.ds-v2-chat-ai{align-self:flex-start;background:#fff;border:1px solid #cbd5e1;color:#0f172a;max-width:92%}
.ds-v2-chip{padding:4px 9px;font-size:11.5px;border-radius:999px;border:1px solid #cbd5e1;background:#fff;color:#334155;cursor:pointer}
.ds-v2-chip:hover{background:#eff6ff;border-color:#93c5fd;color:#1d4ed8}
.ds-v2-modal-backdrop{position:fixed;inset:0;background:rgba(15,23,42,.45);z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px}
.ds-v2-modal{background:#fff;border-radius:12px;max-width:460px;width:100%;padding:20px;box-shadow:0 20px 40px rgba(15,23,42,.25)}
</style>`;

html = replaceExact(html, '</head>', V2_CSS + '\r\n  </head>', 'head-style');

// 2. Chèn bộ nâng cấp dữ liệu 76 bệnh + thị giác máy tính cục bộ + Gemini helper trước function bk(
const V2_ENGINE_HELPER = `
(function(){
  if(window.__dsV2EngineReady)return;
  window.__dsV2EngineReady=true;
  window.__dsGetUserGeminiKey=function(){try{return localStorage.getItem("dermaspec_user_gemini_key")||""}catch{return""}};
  window.__dsSetUserGeminiKey=function(k){try{k?localStorage.setItem("dermaspec_user_gemini_key",String(k).trim()):localStorage.removeItem("dermaspec_user_gemini_key")}catch{}};
  window.__dsOpenGeminiSideTab=function(){
    const ctx=(typeof window.__dermaspecGetStudyContext==="function"&&window.__dermaspecGetStudyContext())||"";
    const prompt=[
      "=== CA BỆNH DERMASPEC VN — NHỜ GEMINI PHÂN TÍCH & HỌC CÙNG ===",
      "Hãy đọc ảnh sang thương tôi dán kèm (nếu có) và dữ liệu lâm sàng bên dưới:",
      "1) Mô tả chi tiết sang thương nguyên phát, thứ phát, bờ giới hạn, màu sắc, phân bố.",
      "2) Đưa ra 3–4 chẩn đoán sơ bộ/phân biệt (kèm % tự tin) và xét nghiệm cần làm (KOH, Wood, Dermoscopy, sinh thiết...).",
      "3) Đối chiếu với kết quả của App DermaSpec (nếu có) rồi MỜI TÔI CÙNG PHÂN TÍCH CẢ 2 qua từng câu hỏi ngắn.",
      "",
      ctx
    ].filter(Boolean).join("\\n");
    try{
      if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(prompt).catch(()=>{})}
      else{
        const ta=document.createElement("textarea");ta.value=prompt;ta.style.position="fixed";ta.style.opacity="0";
        document.body.appendChild(ta);ta.select();try{document.execCommand("copy")}catch{}ta.remove();
      }
    }catch{}
    const url="https://gemini.google.com/app";
    const isMob=/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
    if(isMob){window.open(url,"_blank","noopener");return true;}
    const sw=window.screen.availWidth||1440,sh=window.screen.availHeight||900;
    const w=Math.max(420,Math.min(560,Math.round(sw*0.36)));
    const left=(window.screen.availLeft||0)+sw-w;
    const win=window.open(url,"bslamGeminiSide","popup=yes,width="+w+",height="+sh+",left="+left+",top=0");
    if(!win)window.open(url,"_blank","noopener");
    return true;
  };
  window.__dsCopyFirstImage=async function(imgs){
    if(!imgs||!imgs.length)throw new Error("Chưa có ảnh sang thương.");
    const item=imgs[0];
    if(navigator.clipboard&&window.ClipboardItem){
      const img=new Image();
      img.src=item.dataUrl;
      await new Promise((res,rej)=>{img.onload=res;img.onerror=rej});
      const c=document.createElement("canvas");
      c.width=img.naturalWidth||640;c.height=img.naturalHeight||480;
      c.getContext("2d").drawImage(img,0,0);
      const blob=await new Promise(res=>c.toBlob(res,"image/png"));
      if(blob){await navigator.clipboard.write([new ClipboardItem({"image/png":blob})]);return true}
    }
    return false;
  };
  window.__dsDirectGemini=async function(apiKey,systemInstruction,parts,schema){
    const model="gemini-2.5-flash";
    const body={contents:[{role:"user",parts}],generationConfig:{temperature:0.2}};
    if(systemInstruction)body.systemInstruction={parts:[{text:systemInstruction}]};
    if(schema){body.generationConfig.responseMimeType="application/json";body.generationConfig.responseSchema=schema;}
    const r=await fetch("https://generativelanguage.googleapis.com/v1beta/models/"+model+":generateContent",{
      method:"POST",
      headers:{"Content-Type":"application/json","x-goog-api-key":apiKey},
      body:JSON.stringify(body)
    });
    const j=await r.json().catch(()=>({}));
    if(!r.ok)throw new Error(j&&j.error&&j.error.message||("Gemini HTTP "+r.status));
    const txt=(j&&j.candidates&&j.candidates[0]&&j.candidates[0].content&&j.candidates[0].content.parts||[]).filter(p=>!p.thought).map(p=>p.text||"").join("").trim();
    if(!txt)throw new Error("Gemini không trả về nội dung.");
    return txt.replace(/^\`\`\`(?:json)?\\s*/i,"").replace(/\\s*\`\`\`$/i,"").trim();
  };
  window.__dsCallOfflineOrApi=async function(endpoint,payload){
    const uk=window.__dsGetUserGeminiKey();
    if(window.location.protocol!=="file:"){
      const hdr={"Content-Type":"application/json"};
      if(uk)hdr["x-gemini-api-key"]=uk;
      const res=await fetch(endpoint,{method:"POST",headers:hdr,body:JSON.stringify(payload)});
      const data=await res.json().catch(()=>({}));
      return{ok:res.ok,data};
    }
    if(!uk)return{ok:false,data:{error:"Đang mở file ngoại tuyến (file://). Hãy nhập Khóa Gemini cá nhân ở nút 🔑 Khóa AI để dùng AI."}};
    const imgParts=(Array.isArray(payload.images)?payload.images.slice(0,4):[]).map(it=>{
      const m=/^data:(image\\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i.exec((it&&it.dataUrl||"").trim());
      return m?{inline_data:{mime_type:m[1].toLowerCase()==="image/jpg"?"image/jpeg":m[1].toLowerCase(),data:m[2]}}:null;
    }).filter(Boolean);
    if(endpoint==="/api/dermatology/analyze"){
      const sys="Bạn là Giảng viên BS CKII Da liễu. Phân tích ảnh sang thương và trả về JSON tiếng Việt y khoa chuẩn với đủ các trường: tomTatHinhAnhVaChatLuong, sangThuongNguyenPhat (mảng {tenSangThuong,moTaChiTiet,boGioiHanVaMauSac,yNghiaLamSang}), sangThuongThuPhat (mảng cùng cấu trúc), phanBoVaViTri ({moHinhPhanBo,viTriGiaiPhauGhiNhan,nhanDinhTuongHop}), chanDoanSoBo (mảng 3-4 {tenBenh,maTuDienKhuyenNghi,doTuTinPhanTram,mucDoPhuHop,luanDiemUngHo,diemCanLoaiTru}), canLamSangDeXuat (mảng {tenXetNghiem,mucDoUuTien,mucDichChiDinh,ketQuaKyVong}), huongDieuTri ({nguyenTacXuTri,dieuTriTaiCho,dieuTriToanThan,chamSocVaDuPhong,theoDoiVaChongChiDinh}), dauHieuCanhBaoDo, taiLieuThamKhaoGoiY, luuYChuyenMon, goiYSangThuongTuAnh ({viTriCoThe,sangThuongNguyenPhatGoiY,sangThuongThuPhatGoiY,moHinhPhanBoGoiY}).";
      const txt=await window.__dsDirectGemini(uk,sys,[...imgParts,{text:"Hồ sơ lâm sàng: "+JSON.stringify(payload.intake||{})+"\\nChỉ số ảnh: "+JSON.stringify(payload.pixelMetrics||{})}],{type:"OBJECT",properties:{tomTatHinhAnhVaChatLuong:{type:"STRING"}}});
      return{ok:true,data:{analysis:JSON.parse(txt)}};
    }
    if(endpoint==="/api/dermaspec/co-learn"&&payload.mode==="review-both"){
      const sys="Bạn là Giảng viên Da liễu Socratic. Chấm bài tự phân tích của người học khi đối chiếu cả 2 (App & Gemini) và trả JSON: {diemTuDuyLamSang: number, xepLoai: string, nhanXetTongQuan: string, diemBanPhanTichDung: string[], chiTietBoSotHoacCanChinh: string[], phanTichCaHaiGocNhin: string, cauHoiVanDapTiepTheo: string, goiYTuDuy: string}.";
      const txt=await window.__dsDirectGemini(uk,sys,[...imgParts,{text:"App: "+JSON.stringify(payload.offlineAnalysis||null)+"\\nGemini: "+JSON.stringify(payload.aiAnalysis||null)+"\\nNgười học: "+JSON.stringify(payload.userAnalysis||{})}]);
      return{ok:true,data:{review:JSON.parse(txt)}};
    }
    if(endpoint==="/api/dermaspec/co-learn"&&payload.mode==="chat"){
      const sys="Bạn là Giảng viên Da liễu học cùng. Trả lời JSON: {reply: string, goiYCauHoiTiep: string[]}.";
      const lastQ=(payload.messages||[]).slice(-1)[0]?.text||"";
      const txt=await window.__dsDirectGemini(uk,sys,[...imgParts,{text:(payload.caseContextText||"")+"\\n\\nCâu hỏi: "+lastQ}]);
      return{ok:true,data:JSON.parse(txt)};
    }
    return{ok:false,data:{error:"Endpoint chưa hỗ trợ chế độ file:// trực tiếp."}};
  };
  window.__dsInferLesionsFromPixels=function(a){
    if(!a||!a.analyzedCount)return{primary:[],secondary:[]};
    const roiTag=a.usedRoiCount>0?" (đo trực tiếp trong vùng khoanh ROI)":" (đo trên toàn khung ảnh)";
    const p=[];
    if(a.annularRingScore>=34)p.push({tenSangThuong:"Mảng hồng ban hình khuyên / viền bờ gờ rõ (gợi ý từ ảnh)",moTaChiTiet:"Chỉ số viền ngoại vi đỏ trội hơn trung tâm ("+a.annularRingScore+"/100)"+roiTag+".",boGioiHanVaMauSac:"Hồng ban "+a.erythemaIndex+"/100 · Tương phản bờ "+a.borderContrastScore+"/100.",yNghiaLamSang:"Thường gặp trong nấm da thân, hồng ban đa dạng hoặc vảy phấn hồng."});
    if(a.erythemaIndex>=44&&a.annularRingScore<34)p.push({tenSangThuong:"Dát / Mảng hồng ban viêm (gợi ý từ ảnh)",moTaChiTiet:"Tín hiệu hồng ban nổi bật ("+a.erythemaIndex+"/100)"+roiTag+".",boGioiHanVaMauSac:"Tương phản bờ "+a.borderContrastScore+"/100 · Độ nhám "+a.scaleRoughnessIndex+"/100.",yNghiaLamSang:"Phản ánh phản ứng viêm sung huyết hoạt động tại trung bì nông."});
    if(a.specularVesicleScore>=18)p.push({tenSangThuong:"Mụn nước / Bóng nước căng bóng (gợi ý từ ảnh)",moTaChiTiet:"Ghi nhận các điểm phản quang căng bóng khu trú ("+a.specularVesicleScore+"/100)"+roiTag+".",boGioiHanVaMauSac:"Hồng ban nền "+a.erythemaIndex+"/100 · Bề mặt có ánh dịch.",yNghiaLamSang:"Gợi ý nhóm chàm cấp, tổ đỉa, zona, herpes hoặc ghẻ."});
    if(a.darkPigmentRatio>=24)p.push({tenSangThuong:"Dát / Sẩn / Mảng tăng sắc tố nâu-đen (gợi ý từ ảnh)",moTaChiTiet:"Mật độ điểm ảnh sắc tố sẫm cao ("+a.darkPigmentRatio+"/100)"+roiTag+".",boGioiHanVaMauSac:"Tương phản bờ "+a.borderContrastScore+"/100.",yNghiaLamSang:"Cần phân biệt dày sừng tiết bã, bớt sắc tố, u hắc tố hoặc tăng sắc tố sau viêm."});
    if(a.whiteDepigmentationRatio>=22||a.hypopigmentationContrast>=24)p.push({tenSangThuong:"Dát giảm / mất sắc tố (gợi ý từ ảnh)",moTaChiTiet:"Vùng mất/giảm sắc tố rõ so với da xung quanh ("+Math.max(a.whiteDepigmentationRatio,a.hypopigmentationContrast)+"/100)"+roiTag+".",boGioiHanVaMauSac:"Hồng ban thấp ("+a.erythemaIndex+"/100) · Tương phản trắng "+a.whiteDepigmentationRatio+"/100.",yNghiaLamSang:"Gợi ý bạch biến, lang ben hoặc giảm sắc tố sau viêm."});
    if(p.length===0)p.push({tenSangThuong:"Tổn thương khu trú màu sắc trung tính (gợi ý từ ảnh)",moTaChiTiet:"Ảnh có độ tương phản bờ "+a.borderContrastScore+"/100, hồng ban "+a.erythemaIndex+"/100"+roiTag+".",boGioiHanVaMauSac:"Hãy kết hợp thêm sờ nắn lâm sàng hoặc dùng Gemini Thị giác để nhận diện chi tiết hơn.",yNghiaLamSang:"Độ tương phản thấp hoặc ảnh thiếu sáng có thể che lấp viền sang thương."});
    const s=[];
    if(a.scaleRoughnessIndex>=42)s.push({tenSangThuong:"Vảy da / Bề mặt dày sừng thô nhám (gợi ý từ ảnh)",moTaChiTiet:"Độ biến thiên kết cấu bề mặt cao ("+a.scaleRoughnessIndex+"/100)"+roiTag+".",boGioiHanVaMauSac:"Vảy trắng "+a.whiteDepigmentationRatio+"/100 · Sắc vàng "+a.yellowCrustRatio+"/100.",yNghiaLamSang:"Phù hợp vảy nến, chàm mạn, nấm da hoặc dày sừng."});
    if(a.yellowCrustRatio>=16)s.push({tenSangThuong:"Vảy tiết vàng mật ong / Dịch mủ (gợi ý từ ảnh)",moTaChiTiet:"Ghi nhận phổ màu vàng mật ong / dịch mủ ("+a.yellowCrustRatio+"/100)"+roiTag+".",boGioiHanVaMauSac:"Hồng ban "+a.erythemaIndex+"/100 · Kết cấu "+a.scaleRoughnessIndex+"/100.",yNghiaLamSang:"Gợi ý chốc lây, viêm da tiết bã hoặc bội nhiễm tụ cầu/liên cầu."});
    return{primary:p,secondary:s};
  };
  window.__dsServerLearnedCases=[];
  window.__dsGetLocalLearnedCases=function(){
    try{const r=JSON.parse(localStorage.getItem("dermaspec_learned_cases_v1")||"[]");return Array.isArray(r)?r:[]}catch{return[]}
  };
  window.__dsGetLearnedCases=function(){
    const local=window.__dsGetLocalLearnedCases();
    const srv=Array.isArray(window.__dsServerLearnedCases)?window.__dsServerLearnedCases:[];
    const seen=new Set();
    const out=[];
    for(const item of [...local,...srv]){
      if(!item||!item.confirmedDiseaseName)continue;
      const k=(item.localId||("srv-"+item.id))+"|"+item.confirmedDiseaseName;
      if(seen.has(k))continue;
      seen.add(k);out.push(item);
    }
    return out;
  };
  window.__dsAddLearnedCase=function(entry){
    const list=window.__dsGetLocalLearnedCases();
    const item={...entry,localId:"loc-"+Date.now()+"-"+Math.random().toString(36).slice(2,6),createdAt:new Date().toISOString()};
    list.unshift(item);
    if(list.length>150)list.length=150;
    try{localStorage.setItem("dermaspec_learned_cases_v1",JSON.stringify(list))}catch{}
    return item;
  };
  window.__dsDeleteLearnedCase=function(localId){
    const list=window.__dsGetLocalLearnedCases().filter(x=>x.localId!==localId);
    try{localStorage.setItem("dermaspec_learned_cases_v1",JSON.stringify(list))}catch{}
    return list;
  };
  window.__dsCosine=function(a,b){
    if(!Array.isArray(a)||!Array.isArray(b)||a.length!==b.length)return 0;
    let dot=0,na=0,nb=0;
    for(let i=0;i<a.length;i++){dot+=a[i]*b[i];na+=a[i]*a[i];nb+=b[i]*b[i];}
    return na===0||nb===0?0:dot/(Math.sqrt(na)*Math.sqrt(nb));
  };
  window.__dsComputeLearningBoost=function(diseaseId,bodySites,primaryLesions,pixelVec){
    const all=window.__dsGetLearnedCases().filter(c=>c.confirmedDiseaseId===diseaseId);
    if(!all.length)return{bonus:0,reason:""};
    const siteSet=new Set((bodySites||[]).map(s=>String(s).toLowerCase()));
    const primSet=new Set((primaryLesions||[]).map(s=>String(s).toLowerCase()));
    let best=0,matchCount=0,pearl="";
    for(const c of all){
      let sc=0;
      if(pixelVec&&Array.isArray(c.pixelVector)&&c.pixelVector.length===9){
        const sim=window.__dsCosine(pixelVec,c.pixelVector);
        if(sim>=0.88)sc+=Math.min(12,Math.round((sim-0.85)*80));
      }
      if(Array.isArray(c.bodySites)&&c.bodySites.some(s=>siteSet.has(String(s).toLowerCase())))sc+=5;
      if(Array.isArray(c.primaryLesions)&&c.primaryLesions.some(s=>primSet.has(String(s).toLowerCase())))sc+=5;
      if(sc>0){matchCount++;if(sc>best)best=sc;if(!pearl&&c.clinicalPearl)pearl=c.clinicalPearl;}
    }
    const bonus=Math.min(22,best);
    if(!bonus)return{bonus:0,reason:""};
    return{bonus,reason:"🧠 Học từ "+matchCount+" ca đã xác nhận tương đồng"+(pearl?" ("+pearl.slice(0,80)+")":"")};
  };
  window.__dsNormalizeDataAndRules=function(Dn,pk,fk){
    if(!Array.isArray(Dn)||!Array.isArray(pk))return;
    Dn.forEach(d=>{
      if(!d.phacDoBoYTe){
        const ref=(d.nguonThamKhao&&d.nguonThamKhao[0])||"Tài liệu Da liễu học (BYT / Bolognia / DermNet)";
        d.phacDoBoYTe={
          nguonPhacDo:ref,
          tieuChuanChanDoan:Array.isArray(d.tieuChiDoiChieu)&&d.tieuChiDoiChieu.length?d.tieuChiDoiChieu:[d.tomTatLamSang||d.tenBenh],
          phanDoMucDo:"Đánh giá theo diện tích tổn thương, mức độ triệu chứng cơ năng và dấu hiệu toàn thân.",
          phacDoTaiCho:Array.isArray(d.huongDieuTriChuan)&&d.huongDieuTriChuan.length?d.huongDieuTriChuan:["Chăm sóc da nhẹ nhàng, tránh kích thích và điều trị đặc hiệu theo căn nguyên."],
          phacDoToanThan:["Cân nhắc điều trị toàn thân khi tổn thương lan rộng, có biến chứng hoặc không đáp ứng điều trị tại chỗ."],
          tieuChuanChuyenTuyen:(Array.isArray(d.dauHieuCoDo)&&d.dauHieuCoDo[0])||"Chuyển tuyến chuyên khoa khi tổn thương tiến triển nhanh, sốt, loét hoại tử hoặc cần sinh thiết chẩn đoán."
        };
      }
    });
    const hasRule=new Set(pk.map(r=>r.diseaseId));
    Dn.forEach(d=>{
      if(hasRule.has(d.id))return;
      const sites=Array.isArray(d.viTriDacTrung)?d.viTriDacTrung:[];
      const buckets=fk(sites);
      const safeBuckets=buckets.length?buckets:["trunk","arm_leg","face"];
      const allBuckets=["hand_finger_nail","foot","face","scalp","neck","trunk","flexural","extensor","arm_leg","groin_genital","oral"];
      const incompat=allBuckets.filter(b=>!safeBuckets.includes(b)).slice(0,3);
      const text=(d.tenBenh+" "+(d.tomTatLamSang||"")+" "+(d.sangThuongNguyenPhat||[]).join(" ")).toLowerCase();
      const prim={};
      if(/dát|hồng ban|ban/.test(text))prim["Dát hồng ban phẳng"]=26;
      if(/sẩn/.test(text))prim["Sẩn đỏ / sẩn viêm"]=24;
      if(/mảng/.test(text))prim["Mảng hồng ban ranh giới rõ"]=24;
      if(/mụn nước|bóng nước/.test(text))prim["Mụn nước thành chùm trên nền đỏ"]=28;
      if(/mụn mủ|áp-xe|mủ/.test(text))prim["Cục / nốt chắc sâu"]=26;
      if(/loét|săng/.test(text))prim["Vết loét / săng sinh dục – miệng"]=32;
      if(/sùi|u nhú|mào gà/.test(text))prim["U nhú sùi mềm mào gà / sẩn lõm rốn bóng"]=30;
      if(/mất sắc tố|bạch biến|bạch tạng/.test(text))prim["Dát mất sắc tố trắng sữa"]=32;
      if(/sắc tố|nâu|đen|bớt/.test(text))prim["Mảng nâu đen sần sáp như dán dính"]=28;
      if(!Object.keys(prim).length)prim["Sẩn đỏ / sẩn viêm"]=18;
      const sec={};
      if(/vảy/.test(text))sec["Vảy cám mịn / da khô bong vảy"]=18;
      if(/loét|trợt/.test(text))sec["Vết loét tái phát khó lành"]=20;
      const siteKws=sites.slice(0,5).map(s=>({kw:s.toLowerCase().split(",")[0].trim(),weight:20})).filter(x=>x.kw.length>=2);
      const nameWords=d.tenBenh.toLowerCase().replace(/[()–-]/g," ").split(/\\s+/).filter(w=>w.length>=3).slice(0,4);
      const textKws=nameWords.map(w=>({kw:w,weight:18,reason:"Từ khóa lâm sàng khớp "+d.tenBenh}));
      let vis=[48,34,16,14,12,12,34,18,12];
      if(d.soDoHinhThaiId==="vesicle")vis=[58,28,14,16,12,48,38,10,10];
      else if(d.soDoHinhThaiId==="annular")vis=[52,40,14,12,56,12,44,12,14];
      else if(d.soDoHinhThaiId==="pigment")vis=[24,38,10,12,10,10,48,62,10];
      else if(d.soDoHinhThaiId==="depigment")vis=[18,16,66,8,10,12,42,8,62];
      pk.push({
        diseaseId:d.id,
        compatibleBuckets:safeBuckets,
        incompatibleBuckets:incompat,
        primaryMatches:prim,
        secondaryMatches:sec,
        distributionMatches:{"Khu trú đơn độc":14,"Đối xứng hai bên":10},
        siteKeywords:siteKws,
        symptomMatches:{"Ngứa nhẹ đến vừa":10,"Đau rát / bỏng rát":10},
        textKeywords:textKws,
        visualSignature:vis,
        imageScoreFn:m=>({bonus:0})
      });
    });
  };
})();
`;

html = replaceExact(
  html,
  'function bk(n,t,a){',
  V2_ENGINE_HELPER + '\nfunction bk(n,t,a){',
  'insert-v2-helper'
);

// Tự động điền sang thương từ điểm ảnh trong bk() khi người dùng chưa tích ô nào (tránh TDZ: xử lý i sau khi let i=... đã khởi tạo)
html = replaceExact(
  html,
  'e.length===0&&e.push({tenSangThuong:`Ch\\u01B0a t\\xEDch ch\\u1ECDn sang th\\u01B0\\u01A1ng nguy\\xEAn ph\\xE1t (tham chi\\u1EBFu ${t.tenBenh})`',
  'if(e.length===0&&a&&a.analyzedCount>0){let _inf=window.__dsInferLesionsFromPixels(a);if(_inf.primary.length)e=_inf.primary;}e.length===0&&e.push({tenSangThuong:`Ch\\u01B0a t\\xEDch ch\\u1ECDn sang th\\u01B0\\u01A1ng nguy\\xEAn ph\\xE1t (tham chi\\u1EBFu ${t.tenBenh})`',
  'bk-infer-primary'
);
html = replaceExact(
  html,
  'return{primary:e,secondary:i}}async function wb(',
  'if(i.length===0&&a&&a.analyzedCount>0){let _inf2=window.__dsInferLesionsFromPixels(a);if(_inf2.secondary.length)i=_inf2.secondary;}return{primary:e,secondary:i}}async function wb(',
  'bk-infer-secondary'
);

// Nâng trọng số ảnh & cho phép độ tự tin hợp lý khi chỉ tải ảnh ở wb()
html = replaceExact(
  html,
  ',c=pk.map(E=>{',
  ';window.__dsNormalizeDataAndRules(Dn,pk,fk);let c=pk.map(E=>{',
  'wb-normalize-call'
);

html = replaceExact(
  html,
  'let z=nb(e,E.visualSignature);if(z>=.82){let X=Math.min(8,Math.round((z-.78)*35));M+=X',
  'let z=nb(e,E.visualSignature);if(z>=.76){let X=o?Math.min(10,Math.round((z-.76)*42)):Math.min(28,Math.round((z-.74)*95));M+=X',
  'wb-visual-weight'
);

html = replaceExact(
  html,
  'if(!o)M=Math.max(15,36-N*6);',
  'if(!o){if(a&&a.analyzedCount>0){let q=E.score/Math.max(m,48);M=Math.min(72,Math.max(24,Math.round(q*68)-N*6))}else M=Math.max(15,36-N*6);}',
  'wb-confidence-image'
);

// Áp dụng điểm học hỏi từ các ca đã xác nhận vào wb() khi không vi phạm loại trừ giải phẫu
html = replaceExact(
  html,
  'if(!v&&a&&e){let z=nb(e,E.visualSignature);',
  'if(!v&&window.__dsComputeLearningBoost){let _lb=window.__dsComputeLearningBoost(N.id,t.bodySites,t.primaryLesions,e);if(_lb.bonus>0){M+=_lb.bonus;Y.push(_lb.reason);}}if(!v&&a&&e){let z=nb(e,E.visualSignature);',
  'wb-learning-boost'
);

// 3. Mở khóa kết nối AI trực tuyến khi chạy trên web (chỉ standalone khi file://)
html = replaceExact(
  html,
  'function rd(){let[n,t]=(0,Rn.useState)("assess"),a=!0,',
  'function rd(){let[n,t]=(0,Rn.useState)("assess"),a=typeof window<"u"&&window.location.protocol==="file:",',
  'rd-standalone-flag'
);

// 4. Nâng cấp nút tải bản Offline: tự đóng gói HTML nếu server không có sẵn ZIP
const tStart = html.indexOf('async function T(){');
const tIfIdx = html.indexOf('if(!_){', tStart);
const tRetIdx = html.indexOf('return}', tIfIdx);
if (tStart === -1 || tIfIdx === -1 || tRetIdx === -1) throw new Error('Không tìm thấy mốc [offline-html-fallback]');
html = html.slice(0, tIfIdx) +
  'if(!_){let _clone=document.documentElement.cloneNode(true),_rt=_clone.querySelector("#root");if(_rt)_rt.innerHTML="";_clone.querySelectorAll(".bslam-gemini-wrap,.bslam-gemini-toast,.bslam-gemini-guide").forEach(el=>el.remove());let _h="<!doctype html>\\n"+_clone.outerHTML,_b=new Blob([_h],{type:"text/html;charset=utf-8"}),_u=URL.createObjectURL(_b),_a=document.createElement("a");_a.href=_u;_a.download="DermaSpec-VN-Offline.html";document.body.appendChild(_a);_a.click();document.body.removeChild(_a);window.setTimeout(()=>URL.revokeObjectURL(_u),15e3);r("Đã lưu bản DermaSpec-VN-Offline.html độc lập (gồm đủ 98 bệnh & 97 ảnh) về máy của bạn!");return}' +
  html.slice(tRetIdx + 'return}'.length);

// 5. Thêm state & logic cho Phân tích Cả 2 + Học cùng Gemini trong rd()
const RD_V2_STATES = `
let[dsOffRes,setDsOffRes]=(0,Rn.useState)(null),
[dsAiRes,setDsAiRes]=(0,Rn.useState)(null),
[dsActiveView,setDsActiveView]=(0,Rn.useState)("ai"),
[dsBlindMode,setDsBlindMode]=(0,Rn.useState)(!1),
[dsUserForm,setDsUserForm]=(0,Rn.useState)({lesionDescription:"",diagnosisAndDd:"",workupAndPlan:"",comparisonNote:""}),
[dsCoReview,setDsCoReview]=(0,Rn.useState)(null),
[dsCoLoading,setDsCoLoading]=(0,Rn.useState)(!1),
[dsCoErr,setDsCoErr]=(0,Rn.useState)(null),
[dsChatMsgs,setDsChatMsgs]=(0,Rn.useState)([]),
[dsChatInput,setDsChatInput]=(0,Rn.useState)(""),
[dsChatLoading,setDsChatLoading]=(0,Rn.useState)(!1),
[dsChatSugs,setDsChatSugs]=(0,Rn.useState)(["Chỉ rõ sang thương nguyên phát trên ảnh này","Vì sao loại trừ các chẩn đoán phân biệt?","Nếu đã bôi corticoid thì sang thương đổi thế nào?","Tạo 1 câu hỏi trắc nghiệm từ ca này"]),
[dsKeyModal,setDsKeyModal]=(0,Rn.useState)(!1),
[dsUserKey,setDsUserKey]=(0,Rn.useState)(()=>window.__dsGetUserGeminiKey()),
[dsShowKey,setDsShowKey]=(0,Rn.useState)(!1),
[dsLastPixels,setDsLastPixels]=(0,Rn.useState)(null),
[dsTeachId,setDsTeachId]=(0,Rn.useState)(""),
[dsTeachOther,setDsTeachOther]=(0,Rn.useState)(""),
[dsTeachBasis,setDsTeachBasis]=(0,Rn.useState)("Khám chuyên khoa Da liễu"),
[dsTeachPearl,setDsTeachPearl]=(0,Rn.useState)(""),
[dsTeachSaving,setDsTeachSaving]=(0,Rn.useState)(!1),
[dsTeachMsg,setDsTeachMsg]=(0,Rn.useState)(null),
[dsLearnStats,setDsLearnStats]=(0,Rn.useState)({totalCases:0,appAccuracyPct:0,aiAccuracyPct:0}),
[dsLearnedList,setDsLearnedList]=(0,Rn.useState)(()=>window.__dsGetLearnedCases()),
[dsLearnModal,setDsLearnModal]=(0,Rn.useState)(!1);
(0,Rn.useEffect)(()=>{
  if(a){setDsLearnedList(window.__dsGetLearnedCases());return;}
  fetch("/api/dermaspec/learning-memory",{cache:"no-store"}).then(r=>r.ok?r.json():null).then(j=>{
    if(!j||!Array.isArray(j.cases))return;
    window.__dsServerLearnedCases=j.cases;
    setDsLearnedList(window.__dsGetLearnedCases());
    if(j.stats)setDsLearnStats(j.stats);
  }).catch(()=>{});
},[a]);
(0,Rn.useEffect)(()=>{
  window.__dermaspecGetStudyContext=function(){
    const tabMap={assess:"Da liễu & STI",hair:"Bệnh lý Tóc & Da đầu",nails:"Bệnh lý Móng",atlas:"Thư viện Bệnh học",compare:"Đối chiếu ảnh",vault:"Kho ca bệnh"};
    const lines=["• Phân hệ đang mở: "+(tabMap[n]||n),"• Mã ca: "+d];
    if(N.bodySites.length)lines.push("• Vị trí cơ thể: "+N.bodySites.join(", "));
    if(N.primaryLesions.length)lines.push("• Sang thương nguyên phát đã chọn: "+N.primaryLesions.join(", "));
    if(N.secondaryLesions.length)lines.push("• Sang thương thứ phát đã chọn: "+N.secondaryLesions.join(", "));
    if(N.symptoms.length)lines.push("• Triệu chứng: "+N.symptoms.join(", "));
    if(N.duration||N.triggersAndHistory||N.priorTreatments||N.doctorNotes){
      lines.push("• Bệnh sử/ghi chú: "+[N.duration,N.triggersAndHistory,N.priorTreatments,N.doctorNotes].filter(Boolean).join(" | "));
    }
    if(dsLastPixels){
      lines.push("• Chỉ số đo ảnh cục bộ (0–100): hồng ban="+dsLastPixels.erythemaIndex+", nhám/vảy="+dsLastPixels.scaleRoughnessIndex+", viền khuyên="+dsLastPixels.annularRingScore+", vảy vàng="+dsLastPixels.yellowCrustRatio+", mụn nước="+dsLastPixels.specularVesicleScore+", sắc tố sẫm="+dsLastPixels.darkPigmentRatio+", mất sắc tố="+dsLastPixels.whiteDepigmentationRatio);
    }
    if(dsOffRes&&dsOffRes.chanDoanSoBo){
      lines.push("• Kết quả #1 (App DermaSpec Ngoại tuyến): "+dsOffRes.chanDoanSoBo.map((x,i)=>"#"+(i+1)+" "+x.tenBenh+" ("+x.doTuTinPhanTram+"%)").join("; "));
    }
    if(dsAiRes&&dsAiRes.chanDoanSoBo){
      lines.push("• Kết quả #2 (Gemini Thị giác): "+dsAiRes.chanDoanSoBo.map((x,i)=>"#"+(i+1)+" "+x.tenBenh+" ("+x.doTuTinPhanTram+"%)").join("; "));
    }
    if(dsUserForm.lesionDescription||dsUserForm.diagnosisAndDd||dsUserForm.comparisonNote){
      lines.push("• Bài tự phân tích của người học: "+[dsUserForm.lesionDescription&&("Mô tả: "+dsUserForm.lesionDescription),dsUserForm.diagnosisAndDd&&("Chẩn đoán: "+dsUserForm.diagnosisAndDd),dsUserForm.workupAndPlan&&("Xử trí: "+dsUserForm.workupAndPlan),dsUserForm.comparisonNote&&("Đối chiếu cả 2: "+dsUserForm.comparisonNote)].filter(Boolean).join(" | "));
    }
    return lines.join("\\n");
  };
},[n,d,N,dsLastPixels,dsOffRes,dsAiRes,dsUserForm]);
`;

html = replaceExact(
  html,
  '[Rt,Qn]=(0,Rn.useState)(Dn[0].id);',
  '[Rt,Qn]=(0,Rn.useState)(Dn[0].id);' + RD_V2_STATES,
  'rd-v2-states'
);

// Reset states trong vi() (Ca mới)
html = replaceExact(
  html,
  'function vi(){f(`case-${Date.now()}`),x(Uc()),E([]),M(hd()),v(null),O(null),t("assess")}',
  'function vi(){f(`case-${Date.now()}`),x(Uc()),E([]),M(hd()),v(null),setDsOffRes(null),setDsAiRes(null),setDsCoReview(null),setDsCoErr(null),setDsChatMsgs([]),setDsUserForm({lesionDescription:"",diagnosisAndDd:"",workupAndPlan:"",comparisonNote:""}),setDsLastPixels(null),O(null),t("assess")}',
  'rd-vi-reset'
);

// Cập nhật Tl() để lưu dsOffRes & pixel metrics
html = replaceExact(
  html,
  'let $=await wb(w,N);v($);',
  'let _px=await kl(w);setDsLastPixels(_px);let $=await wb(w,N);setDsOffRes($);v($);setDsActiveView("offline");',
  'rd-tl-save'
);

// Cập nhật _u() (AI phân tích) để hỗ trợ cả khóa cá nhân + pixelMetrics + lưu dsAiRes
const NEW_AI_CALL = `
async function _u(){
  O(null);Vn("ai");
  if(!(w.length>0||N.primaryLesions.length>0||N.secondaryLesions.length>0||N.bodySites.length>0||N.symptoms.length>0||N.duration.trim().length>0||N.triggersAndHistory.trim().length>0||N.doctorNotes.trim().length>0)){
    O("Vui lòng tải ít nhất một ảnh sang thương hoặc điền dữ liệu lâm sàng trước khi phân tích bằng AI Thị giác.");return;
  }
  q(!0);X("ai");
  try{
    let _px=await kl(w);setDsLastPixels(_px);
    let{ok:_ok,data:$}=await window.__dsCallOfflineOrApi("/api/dermatology/analyze",{images:w.map(In=>({dataUrl:In.dataUrl,lesionRoi:In.lesionRoi})),intake:N,pixelMetrics:_px});
    if($.quota&&typeof $.quota.remaining=="number")yt(In=>({...In,dailyLimitPerIp:$.quota.limit??In.dailyLimitPerIp,remainingToday:$.quota.remaining}));
    if(!_ok||!$.analysis){O($.error||"Không thể hoàn tất phân tích AI trực tuyến lúc này. Bạn có thể dùng chế độ Phân tích Ngoại tuyến ngay lập tức.");return;}
    let _n=$.analysis.chanDoanSoBo.map(In=>Dn.find(Fn=>Fn.id===In.maTuDienKhuyenNghi)).find(In=>!!In);
    let yn={...$.analysis,cheDoPhanTich:"ai",phacDoBoYTe:_n?_n.phacDoBoYTe:void 0};
    setDsAiRes(yn);v(yn);setDsActiveView("ai");_n&&Qn(_n.id);
    return yn;
  }catch{
    O("Không kết nối được tới máy chủ phân tích AI trực tuyến. Bạn có thể chuyển sang nút Phân tích Ngoại tuyến miễn phí.");
  }finally{q(!1);X(null);}
}
async function runBothAnalyses(){
  O(null);
  if(!(w.length>0||N.primaryLesions.length>0||N.secondaryLesions.length>0||N.bodySites.length>0||N.symptoms.length>0||N.duration.trim().length>0||N.triggersAndHistory.trim().length>0||N.doctorNotes.trim().length>0)){
    O("Vui lòng tải ít nhất 1 ảnh sang thương hoặc nhập dữ liệu lâm sàng.");return;
  }
  q(!0);X("ai");
  try{
    let _px=await kl(w);setDsLastPixels(_px);
    let offRes=await wb(w,N);
    setDsOffRes(offRes);
    let _uk=window.__dsGetUserGeminiKey();
    let aiOk=null;
    if((!a&&Tn.aiAvailable)||_uk){
      try{
        let{ok:_ok,data:$}=await window.__dsCallOfflineOrApi("/api/dermatology/analyze",{images:w.map(In=>({dataUrl:In.dataUrl,lesionRoi:In.lesionRoi})),intake:N,pixelMetrics:_px});
        if($.quota&&typeof $.quota.remaining=="number")yt(In=>({...In,dailyLimitPerIp:$.quota.limit??In.dailyLimitPerIp,remainingToday:$.quota.remaining}));
        if(_ok&&$.analysis){
          let _n=$.analysis.chanDoanSoBo.map(In=>Dn.find(Fn=>Fn.id===In.maTuDienKhuyenNghi)).find(In=>!!In);
          aiOk={...$.analysis,cheDoPhanTich:"ai",phacDoBoYTe:_n?_n.phacDoBoYTe:void 0};
          setDsAiRes(aiOk);
        }else if($.error){O($.error);}
      }catch{}
    }
    if(aiOk){v(aiOk);setDsActiveView("ai");let _n=aiOk.chanDoanSoBo.map(In=>Dn.find(Fn=>Fn.id===In.maTuDienKhuyenNghi)).find(In=>!!In);_n&&Qn(_n.id);r("Đã chạy xong Cả 2 (App DermaSpec + Gemini Thị giác). Hãy đối chiếu và tự phân tích bên phải!");}
    else{v(offRes);setDsActiveView("offline");let _n=offRes.chanDoanSoBo.find(yn=>Dn.some(In=>In.id===yn.maTuDienKhuyenNghi));_n&&Qn(_n.maTuDienKhuyenNghi);}
  }finally{q(!1);X(null);}
}
function applyAiSuggestions(aiObj){
  let g=aiObj&&aiObj.goiYSangThuongTuAnh;if(!g)return;
  M(prev=>({
    ...prev,
    bodySites:g.viTriCoThe&&g.viTriCoThe.length?Array.from(new Set([...prev.bodySites,...g.viTriCoThe])):prev.bodySites,
    primaryLesions:g.sangThuongNguyenPhatGoiY&&g.sangThuongNguyenPhatGoiY.length?Array.from(new Set([...prev.primaryLesions,...g.sangThuongNguyenPhatGoiY])):prev.primaryLesions,
    secondaryLesions:g.sangThuongThuPhatGoiY&&g.sangThuongThuPhatGoiY.length?Array.from(new Set([...prev.secondaryLesions,...g.sangThuongThuPhatGoiY])):prev.secondaryLesions,
    distributionPatterns:g.moHinhPhanBoGoiY&&g.moHinhPhanBoGoiY.length?Array.from(new Set([...prev.distributionPatterns,...g.moHinhPhanBoGoiY])):prev.distributionPatterns
  }));
  r("Đã điền gợi ý sang thương & vị trí từ Gemini vào phiếu khám!");
}
async function submitCoLearnReview(){
  setDsCoErr(null);setDsCoLoading(!0);
  try{
    let{ok:_ok,data:j}=await window.__dsCallOfflineOrApi("/api/dermaspec/co-learn",{
      mode:"review-both",specialty:"da-lieu",
      images:w.map(In=>({dataUrl:In.dataUrl,lesionRoi:In.lesionRoi})),
      intake:N,offlineAnalysis:dsOffRes,aiAnalysis:dsAiRes,userAnalysis:dsUserForm
    });
    if(j.quota&&typeof j.quota.remaining=="number")yt(In=>({...In,dailyLimitPerIp:j.quota.limit??In.dailyLimitPerIp,remainingToday:j.quota.remaining}));
    if(!_ok||!j.review){setDsCoErr(j.error||"Không thể chấm phản biện lúc này.");return;}
    setDsCoReview(j.review);
  }catch(e){setDsCoErr(e&&e.message||"Không kết nối được máy chủ Gemini Học cùng.");}
  finally{setDsCoLoading(!1);}
}
async function sendCoLearnChat(msgText){
  let txt=String(msgText||dsChatInput||"").trim();if(!txt||dsChatLoading)return;
  let next=[...dsChatMsgs,{role:"user",text:txt}];
  setDsChatMsgs(next);if(!msgText)setDsChatInput("");setDsChatLoading(!0);setDsCoErr(null);
  try{
    let ctx=window.__dermaspecGetStudyContext?window.__dermaspecGetStudyContext():"";
    let{ok:_ok,data:j}=await window.__dsCallOfflineOrApi("/api/dermaspec/co-learn",{
      mode:"chat",specialty:"da-lieu",
      images:w.map(In=>({dataUrl:In.dataUrl,lesionRoi:In.lesionRoi})),
      caseContextText:ctx,messages:next
    });
    if(j.quota&&typeof j.quota.remaining=="number")yt(In=>({...In,dailyLimitPerIp:j.quota.limit??In.dailyLimitPerIp,remainingToday:j.quota.remaining}));
    if(!_ok||!j.reply){setDsCoErr(j.error||"Không nhận được phản hồi từ Gemini.");return;}
    setDsChatMsgs([...next,{role:"model",text:j.reply}]);
    if(Array.isArray(j.goiYCauHoiTiep)&&j.goiYCauHoiTiep.length)setDsChatSugs(j.goiYCauHoiTiep);
  }catch(e){setDsCoErr(e&&e.message||"Không kết nối được Gemini Học cùng.");}
  finally{setDsChatLoading(!1);}
}
async function submitTeachApp(){
  let isOther=dsTeachId==="__other__";
  let dis=isOther?null:Dn.find(d=>d.id===dsTeachId);
  let confName=isOther?dsTeachOther.trim():(dis?dis.tenBenh:"");
  let confId=dis?dis.id:"";
  if(!confName){setDsTeachMsg("Vui lòng chọn hoặc nhập tên chẩn đoán chính xác trước khi lưu.");return;}
  setDsTeachSaving(!0);setDsTeachMsg(null);
  try{
    let px=dsLastPixels||(w.length>0?await kl(w):null);
    if(px&&!dsLastPixels)setDsLastPixels(px);
    let vec=px?$y(px):null;
    let appTop=dsOffRes&&dsOffRes.chanDoanSoBo&&dsOffRes.chanDoanSoBo[0]||null;
    let aiTop=dsAiRes&&dsAiRes.chanDoanSoBo&&dsAiRes.chanDoanSoBo[0]||null;
    let payload={
      specialty:"da-lieu",
      confirmedDiseaseId:confId,
      confirmedDiseaseName:confName,
      confirmationBasis:dsTeachBasis,
      appTopId:appTop?appTop.maTuDienKhuyenNghi||"":"",
      appTopName:appTop?appTop.tenBenh||"":"",
      aiTopId:aiTop?aiTop.maTuDienKhuyenNghi||"":"",
      aiTopName:aiTop?aiTop.tenBenh||"":"",
      bodySites:N.bodySites,
      primaryLesions:N.primaryLesions,
      secondaryLesions:N.secondaryLesions,
      symptoms:N.symptoms,
      distributionPatterns:N.distributionPatterns,
      pixelVector:vec,
      clinicalPearl:dsTeachPearl.trim()
    };
    window.__dsAddLearnedCase(payload);
    if(!a){
      let res=await fetch("/api/dermaspec/feedback",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
      let j=await res.json().catch(()=>({}));
      if(res.ok&&j.stats)setDsLearnStats(j.stats);
    }
    setDsLearnedList(window.__dsGetLearnedCases());
    setDsTeachPearl("");
    setDsTeachMsg("✓ Đã lưu chẩn đoán chuẩn “"+confName+"”! App Ngoại tuyến và Gemini sẽ dùng ca này để hiệu chỉnh các ca tương tự.");
    r("App đã học thêm 1 ca chẩn đoán chính xác!");
  }catch(e){
    setDsTeachMsg("Đã lưu cục bộ trên máy (chưa đồng bộ được máy chủ).");
  }finally{setDsTeachSaving(!1);}
}
`;

// Thay thế hàm _u() cũ
const uStart = html.indexOf('async function _u(){');
const uEnd = html.indexOf('async function zu(){', uStart);
if (uStart === -1 || uEnd === -1) throw new Error('Không tìm thấy ranh giới async function _u()');
html = html.slice(0, uStart) + NEW_AI_CALL + html.slice(uEnd);

// Gắn header x-gemini-api-key cho tab Tóc và tab Móng
html = html.replace(
  'fetch("/api/hair/analyze",{method:"POST",headers:{"Content-Type":"application/json"}',
  'fetch("/api/hair/analyze",{method:"POST",headers:{"Content-Type":"application/json",...(window.__dsGetUserGeminiKey()?{"x-gemini-api-key":window.__dsGetUserGeminiKey()}:{})}'
);
html = html.replace(
  'fetch("/api/nail/analyze",{method:"POST",headers:{"Content-Type":"application/json"}',
  'fetch("/api/nail/analyze",{method:"POST",headers:{"Content-Type":"application/json",...(window.__dsGetUserGeminiKey()?{"x-gemini-api-key":window.__dsGetUserGeminiKey()}:{})}'
);

// 6. Gắn thanh công cụ trên Header: khe #dermaspec-gemini-study-slot + Chép ảnh + Khóa AI + Modal Khóa AI
const HEADER_TOOLS = `(0,L.jsxs)("div",{className:"shrink-0 flex items-center gap-2",children:[
(0,L.jsx)("span",{id:"dermaspec-gemini-study-slot"}),
w.length>0&&(0,L.jsx)("button",{type:"button",onClick:()=>{window.__dsCopyFirstImage(w).then(ok=>r(ok?"Đã chép ảnh sang thương vào bộ nhớ tạm — dán Ctrl+V vào Gemini!":"Trình duyệt chưa hỗ trợ chép ảnh trực tiếp.")).catch(()=>r("Không chép được ảnh."))},className:"ds-v2-btn ds-v2-btn-ghost",title:"Chép ảnh sang thương để dán vào Gemini",children:"📋 Chép ảnh"}),
(0,L.jsx)("button",{type:"button",onClick:()=>setDsKeyModal(!0),className:"ds-v2-btn ds-v2-btn-ghost",title:"Cài đặt Khóa Gemini cá nhân (tùy chọn)",children:dsUserKey?"🔑 Khóa AI ✓":"🔑 Khóa AI"}),
a?(0,L.jsx)("button",{type:"button",onClick:e?j:vi,className:"inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap shrink-0",children:e?(0,L.jsxs)(L.Fragment,{children:[(0,L.jsx)(Ue,{className:"w-3.5 h-3.5","aria-hidden":"true"}),"Khóa phiên"]}):(0,L.jsxs)(L.Fragment,{children:[(0,L.jsx)(Ma,{className:"w-3.5 h-3.5","aria-hidden":"true"}),"Ca khám mới"]})}):(0,L.jsxs)("button",{type:"button",onClick:()=>void T(),disabled:tn,className:"inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0",children:[(0,L.jsx)(Ja,{className:"w-3.5 h-3.5","aria-hidden":"true"}),tn?"Đang lưu...":"Lưu bản Offline"]})
]})`;

const hdrStart = html.indexOf('(0,L.jsx)("div",{className:"shrink-0",children:a?', html.indexOf('function rd(){'));
const hdrEndMarker = 'Offline (.ZIP)"]})})';
const hdrEnd = html.indexOf(hdrEndMarker, hdrStart);
if (hdrStart === -1 || hdrEnd === -1) throw new Error('Không tìm thấy mốc [header-right-tools]');
html = html.slice(0, hdrStart) + HEADER_TOOLS + html.slice(hdrEnd + hdrEndMarker.length);

// 7. Thêm thanh "Phân tích Sang thương Ngay từ Ảnh" ngay dưới component Cl (tải ảnh)
const QUICK_ACTION_BAR = `
(0,L.jsx)("section",{className:"bg-white border border-slate-200 rounded-xl p-5",children:(0,L.jsxs)(L.Fragment,{children:[
  (0,L.jsx)(Cl,{images:w,onChange:E,onCompareImage:()=>t("compare")}),
  (0,L.jsxs)("div",{className:"ds-v2-bar",children:[
    (0,L.jsx)("button",{type:"button",disabled:U,onClick:()=>void runBothAnalyses(),className:"ds-v2-btn ds-v2-btn-both",children:U?"⏳ Đang phân tích...":"⚡ Phân tích Cả 2 (App + Gemini)"}),
    ((!a&&Tn.aiAvailable)||Boolean(dsUserKey))&&(0,L.jsx)("button",{type:"button",disabled:U||(!dsUserKey&&Tn.remainingToday<=0),onClick:()=>void _u(),className:"ds-v2-btn ds-v2-btn-ai",children:"✨ Chỉ Gemini Thị giác"}),
    (0,L.jsx)("button",{type:"button",disabled:U,onClick:()=>void Tl(),className:"ds-v2-btn ds-v2-btn-off",children:"🔬 Chỉ App Ngoại tuyến (76 bệnh)"}),
    (0,L.jsx)("button",{type:"button",onClick:()=>{window.__dsOpenGeminiSideTab();r("Đã chép ca bệnh vào bộ nhớ tạm & mở Gemini ở tab phụ — bấm Ctrl+V (và dán ảnh nếu có) vào ô chat Gemini!");},className:"ds-v2-btn ds-v2-btn-ghost",title:"Tự chép dữ liệu ca bệnh và mở Gemini ở cửa sổ bên cạnh",children:"↗ Mở Gemini tab phụ"}),
    dsAiRes&&dsAiRes.goiYSangThuongTuAnh&&(0,L.jsx)("button",{type:"button",onClick:()=>applyAiSuggestions(dsAiRes),className:"ds-v2-btn ds-v2-btn-ghost",children:"🪄 Điền sang thương AI đọc vào phiếu"})
  ]})
]})})
`;

html = replaceExact(
  html,
  '(0,L.jsx)("section",{className:"bg-white border border-slate-200 rounded-xl p-5",children:(0,L.jsx)(Cl,{images:w,onChange:E,onCompareImage:()=>t("compare")})})',
  QUICK_ACTION_BAR,
  'quick-action-bar'
);

// 8. Chèn Khung "Đối chiếu Cả 2 + Nhờ Bạn Phân tích & Học cùng Gemini" ngay trên panel kết quả Gy
const CO_LEARN_PANEL = `
(0,L.jsxs)("div",{className:"xl:col-span-7 space-y-5",children:[
  (0,L.jsxs)("div",{className:"ds-v2-card",children:[
    (0,L.jsxs)("div",{className:"ds-v2-card-head",children:[
      (0,L.jsxs)("div",{children:[
        (0,L.jsx)("h3",{className:"text-sm font-bold text-slate-900",children:"🎓 Học cùng Gemini & Nhờ Bạn Phân tích Cả 2"}),
        (0,L.jsx)("p",{className:"text-xs text-slate-500 mt-0.5",children:"Đối chiếu góc nhìn của App DermaSpec (đo điểm ảnh + 76 bệnh) và AI Thị giác Gemini, rồi tự biện luận để Gemini chấm phản biện."})
      ]}),
      (0,L.jsx)("button",{type:"button",onClick:()=>setDsBlindMode(b=>!b),className:"ds-v2-btn ds-v2-btn-ghost",children:dsBlindMode?"👁️ Hiện lại kết quả máy":"🙈 Che gợi ý máy để tự đọc trước"})
    ]}),
    (!dsBlindMode&&(dsOffRes||dsAiRes))&&(0,L.jsxs)("div",{className:"space-y-3 mb-4",children:[
      (0,L.jsxs)("div",{className:"flex flex-wrap items-center justify-between gap-2",children:[
        (0,L.jsx)("span",{className:"text-xs font-semibold text-slate-800",children:"So sánh nhanh Cả 2 hệ thống:"}),
        (dsOffRes&&dsAiRes)&&(0,L.jsx)("span",{className:"ds-v2-badge "+(dsOffRes.chanDoanSoBo[0]?.maTuDienKhuyenNghi===dsAiRes.chanDoanSoBo[0]?.maTuDienKhuyenNghi?"ds-v2-badge-ok":"ds-v2-badge-diff"),children:dsOffRes.chanDoanSoBo[0]?.maTuDienKhuyenNghi===dsAiRes.chanDoanSoBo[0]?.maTuDienKhuyenNghi?"✓ Đồng thuận chẩn đoán #1":"⚖️ Khác góc nhìn #1 — Rất tốt để bạn biện luận!"})
      ]}),
      (0,L.jsxs)("div",{className:"ds-v2-grid-2",children:[
        (0,L.jsxs)("div",{className:"ds-v2-col ds-v2-col-off",children:[
          (0,L.jsxs)("div",{className:"flex items-center justify-between mb-2",children:[
            (0,L.jsx)("span",{className:"text-xs font-bold text-emerald-900",children:"1. App DermaSpec (Ngoại tuyến)"}),
            dsOffRes&&(0,L.jsx)("button",{type:"button",onClick:()=>{v(dsOffRes);setDsActiveView("offline")},className:"text-[11px] font-semibold text-emerald-700 underline",children:dsActiveView==="offline"?"Đang xem chi tiết":"Xem chi tiết"})
          ]}),
          dsOffRes?(0,L.jsxs)("div",{className:"space-y-1.5",children:[
            dsOffRes.chanDoanSoBo.slice(0,3).map((it,idx)=>(0,L.jsxs)("div",{className:"text-xs",children:[
              (0,L.jsxs)("div",{className:"flex justify-between font-medium text-slate-800",children:[(0,L.jsx)("span",{children:"#"+(idx+1)+" "+it.tenBenh}),(0,L.jsx)("span",{className:"font-mono",children:it.doTuTinPhanTram+"%"})]}),
              (0,L.jsx)("div",{className:"ds-v2-meter",children:(0,L.jsx)("div",{className:"ds-v2-meter-fill",style:{width:it.doTuTinPhanTram+"%",background:"#059669"}})})
            ]},idx)),
            dsLastPixels&&(0,L.jsx)("div",{className:"text-[11px] text-slate-600 pt-1",children:"Đo ảnh: Hồng ban "+dsLastPixels.erythemaIndex+" · Nhám/vảy "+dsLastPixels.scaleRoughnessIndex+" · Viền khuyên "+dsLastPixels.annularRingScore+" · Vảy vàng "+dsLastPixels.yellowCrustRatio})
          ]}):(0,L.jsx)("p",{className:"text-xs text-slate-500",children:"Chưa chạy phân tích Ngoại tuyến."})
        ]}),
        (0,L.jsxs)("div",{className:"ds-v2-col ds-v2-col-ai",children:[
          (0,L.jsxs)("div",{className:"flex items-center justify-between mb-2",children:[
            (0,L.jsx)("span",{className:"text-xs font-bold text-blue-900",children:"2. AI Thị giác Gemini"}),
            dsAiRes&&(0,L.jsx)("button",{type:"button",onClick:()=>{v(dsAiRes);setDsActiveView("ai")},className:"text-[11px] font-semibold text-blue-700 underline",children:dsActiveView==="ai"?"Đang xem chi tiết":"Xem chi tiết"})
          ]}),
          dsAiRes?(0,L.jsxs)("div",{className:"space-y-1.5",children:[
            dsAiRes.chanDoanSoBo.slice(0,3).map((it,idx)=>(0,L.jsxs)("div",{className:"text-xs",children:[
              (0,L.jsxs)("div",{className:"flex justify-between font-medium text-slate-800",children:[(0,L.jsx)("span",{children:"#"+(idx+1)+" "+it.tenBenh}),(0,L.jsx)("span",{className:"font-mono",children:it.doTuTinPhanTram+"%"})]}),
              (0,L.jsx)("div",{className:"ds-v2-meter",children:(0,L.jsx)("div",{className:"ds-v2-meter-fill",style:{width:it.doTuTinPhanTram+"%"}})})
            ]},idx)),
            dsAiRes.phanBoVaViTri&&(0,L.jsx)("div",{className:"text-[11px] text-slate-600 pt-1",children:"AI nhận diện: "+((dsAiRes.phanBoVaViTri.viTriGiaiPhauGhiNhan||[]).join(", ")||dsAiRes.phanBoVaViTri.moHinhPhanBo)})
          ]}):(0,L.jsx)("p",{className:"text-xs text-slate-500",children:"Chưa chạy Gemini Thị giác (bấm '⚡ Phân tích Cả 2' ở bên trái)."})
        ]})
      ]})
    ]}),
    (0,L.jsxs)("div",{className:"space-y-3 pt-2 border-t border-slate-200",children:[
      (0,L.jsx)("div",{className:"text-xs font-semibold text-slate-800",children:"📝 Nhờ Bạn tự phân tích sang thương & nhận định Cả 2:"}),
      (0,L.jsxs)("div",{className:"ds-v2-grid-2",children:[
        (0,L.jsxs)("div",{children:[
          (0,L.jsx)("label",{className:"block text-[11px] font-medium text-slate-600 mb-1",children:"1) Mô tả sang thương cơ bản bạn quan sát thấy"}),
          (0,L.jsx)("textarea",{rows:2,className:"ds-v2-textarea",placeholder:"VD: Mảng hồng ban hình khuyên bờ gờ cao có vảy mịn ngoại vi, lành ở giữa...",value:dsUserForm.lesionDescription,onChange:e=>setDsUserForm(f=>({...f,lesionDescription:e.target.value}))})
        ]}),
        (0,L.jsxs)("div",{children:[
          (0,L.jsx)("label",{className:"block text-[11px] font-medium text-slate-600 mb-1",children:"2) Chẩn đoán sơ bộ & Chẩn đoán phân biệt của bạn"}),
          (0,L.jsx)("textarea",{rows:2,className:"ds-v2-textarea",placeholder:"VD: Nghĩ nhiều Nấm da thân biến dạng do corticoid; phân biệt chàm đồng tiền, vảy nến...",value:dsUserForm.diagnosisAndDd,onChange:e=>setDsUserForm(f=>({...f,diagnosisAndDd:e.target.value}))})
        ]})
      ]}),
      (0,L.jsxs)("div",{className:"ds-v2-grid-2",children:[
        (0,L.jsxs)("div",{children:[
          (0,L.jsx)("label",{className:"block text-[11px] font-medium text-slate-600 mb-1",children:"3) Cận lâm sàng & hướng xử trí bạn đề xuất"}),
          (0,L.jsx)("input",{type:"text",className:"ds-v2-input",placeholder:"VD: Soi tươi KOH, ngưng corticoid bôi, kháng nấm tại chỗ...",value:dsUserForm.workupAndPlan,onChange:e=>setDsUserForm(f=>({...f,workupAndPlan:e.target.value}))})
        ]}),
        (0,L.jsxs)("div",{children:[
          (0,L.jsx)("label",{className:"block text-[11px] font-medium text-slate-600 mb-1",children:"4) Đối chiếu Cả 2 (App vs Gemini): bên nào sát ảnh hơn?"}),
          (0,L.jsx)("input",{type:"text",className:"ds-v2-input",placeholder:"VD: Đồng ý với Gemini ở điểm..., còn App đo màu giúp thấy...",value:dsUserForm.comparisonNote,onChange:e=>setDsUserForm(f=>({...f,comparisonNote:e.target.value}))})
        ]})
      ]}),
      (0,L.jsxs)("div",{className:"flex flex-wrap items-center gap-2",children:[
        (0,L.jsx)("button",{type:"button",disabled:dsCoLoading,onClick:()=>void submitCoLearnReview(),className:"ds-v2-btn ds-v2-btn-both",children:dsCoLoading?"⏳ Gemini đang chấm & phản biện...":"🎓 Nhờ Gemini Học cùng chấm & phản biện bài phân tích của tôi"})
      ]}),
      dsCoErr&&(0,L.jsxs)("div",{className:"text-xs text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2 flex flex-wrap items-center justify-between gap-2",children:[
        (0,L.jsx)("span",{children:dsCoErr}),
        (0,L.jsx)("button",{type:"button",onClick:()=>{window.__dsOpenGeminiSideTab();r("Đã chép ca bệnh & mở Gemini ở tab phụ — bấm Ctrl+V vào ô chat Gemini!");},className:"ds-v2-btn ds-v2-btn-ghost",children:"↗ Mở Gemini tab phụ"})
      ]}),
      dsCoReview&&(0,L.jsxs)("div",{className:"bg-blue-50/60 border border-blue-200 rounded-lg p-3.5 space-y-2 text-xs",children:[
        (0,L.jsxs)("div",{className:"flex flex-wrap items-center justify-between gap-2",children:[
          (0,L.jsx)("span",{className:"font-bold text-blue-950",children:"📊 Đánh giá tư duy lâm sàng: "+dsCoReview.diemTuDuyLamSang+"/100 ("+dsCoReview.xepLoai+")"}),
          (0,L.jsx)("span",{className:"ds-v2-badge ds-v2-badge-info",children:"Phản biện Socratic"})
        ]}),
        (0,L.jsx)("p",{className:"text-slate-800 leading-relaxed",children:dsCoReview.nhanXetTongQuan}),
        (0,L.jsxs)("div",{className:"ds-v2-grid-2",children:[
          (0,L.jsxs)("div",{children:[
            (0,L.jsx)("div",{className:"font-semibold text-emerald-800 mb-1",children:"✓ Điểm bạn phân tích đúng:"}),
            (0,L.jsx)("ul",{className:"list-disc pl-4 space-y-0.5 text-slate-700",children:(dsCoReview.diemBanPhanTichDung||[]).map((s,i)=>(0,L.jsx)("li",{children:s},i))})
          ]}),
          (0,L.jsxs)("div",{children:[
            (0,L.jsx)("div",{className:"font-semibold text-amber-800 mb-1",children:"△ Chi tiết bỏ sót / cần chỉnh:"}),
            (0,L.jsx)("ul",{className:"list-disc pl-4 space-y-0.5 text-slate-700",children:(dsCoReview.chiTietBoSotHoacCanChinh||[]).map((s,i)=>(0,L.jsx)("li",{children:s},i))})
          ]})
        ]}),
        (0,L.jsxs)("p",{className:"text-slate-800 bg-white border border-blue-100 rounded p-2.5",children:[(0,L.jsx)("b",{children:"⚖️ Phân tích Cả 2 (App vs Gemini): "}),dsCoReview.phanTichCaHaiGocNhin]}),
        (0,L.jsxs)("p",{className:"text-blue-900 font-medium",children:["❓ Câu hỏi vấn đáp tiếp: ",dsCoReview.cauHoiVanDapTiepTheo]})
      ]}),
      (0,L.jsxs)("div",{className:"pt-2 border-t border-slate-200 space-y-2",children:[
        (0,L.jsx)("div",{className:"text-xs font-semibold text-slate-800",children:"💬 Thảo luận tiếp cùng Gemini ngay trên ca này:"}),
        dsChatMsgs.length>0&&(0,L.jsx)("div",{className:"ds-v2-chat-box",children:dsChatMsgs.map((m,i)=>(0,L.jsx)("div",{className:"ds-v2-chat-msg "+(m.role==="user"?"ds-v2-chat-user":"ds-v2-chat-ai"),children:m.text},i))}),
        (0,L.jsx)("div",{className:"flex flex-wrap gap-1.5",children:dsChatSugs.map((sg,i)=>(0,L.jsx)("button",{type:"button",onClick:()=>void sendCoLearnChat(sg),className:"ds-v2-chip",children:sg},i))}),
        (0,L.jsxs)("div",{className:"flex gap-2",children:[
          (0,L.jsx)("input",{type:"text",className:"ds-v2-input",placeholder:"Hỏi Gemini bất kỳ chi tiết nào về sang thương, cận lâm sàng hoặc phác đồ...",value:dsChatInput,onChange:e=>setDsChatInput(e.target.value),onKeyDown:e=>{if(e.key==="Enter"){e.preventDefault();void sendCoLearnChat();}}}),
          (0,L.jsx)("button",{type:"button",disabled:dsChatLoading,onClick:()=>void sendCoLearnChat(),className:"ds-v2-btn ds-v2-btn-ai",children:dsChatLoading?"...":"Gửi"})
        ]})
      ]}),
      (0,L.jsxs)("div",{className:"pt-3 border-t border-slate-200 space-y-2.5 bg-emerald-50/50 border border-emerald-200 rounded-lg p-3.5",children:[
        (0,L.jsxs)("div",{className:"flex flex-wrap items-center justify-between gap-2",children:[
          (0,L.jsx)("div",{className:"text-xs font-bold text-emerald-950",children:"🧠 Dạy App — Đưa ra Chẩn đoán Chính xác để App Học hỏi"}),
          (0,L.jsx)("button",{type:"button",onClick:()=>setDsLearnModal(!0),className:"ds-v2-btn ds-v2-btn-ghost",children:"📚 Sổ học hỏi ("+Math.max(dsLearnStats.totalCases,dsLearnedList.length)+" ca)"})
        ]}),
        (0,L.jsx)("p",{className:"text-[11px] text-slate-600 leading-relaxed",children:"Chỉ lưu ẩn danh đặc trưng sang thương + kết quả xác nhận (không lưu ảnh). Cả App Ngoại tuyến lẫn Gemini đều tự hiệu chỉnh theo các ca bạn đã xác nhận."}),
        (0,L.jsxs)("div",{className:"ds-v2-grid-2",children:[
          (0,L.jsxs)("div",{children:[
            (0,L.jsx)("label",{className:"block text-[11px] font-medium text-slate-700 mb-1",children:"Chẩn đoán chính xác thực tế"}),
            (0,L.jsxs)("select",{className:"ds-v2-input",value:dsTeachId,onChange:e=>setDsTeachId(e.target.value),children:[
              (0,L.jsx)("option",{value:"",children:"-- Chọn bệnh chuẩn (76 bệnh Da & STI) --"}),
              Dn.map(d=>(0,L.jsx)("option",{value:d.id,children:d.tenBenh+" ("+d.nhomBenh+")"},d.id)),
              (0,L.jsx)("option",{value:"__other__",children:"+ Bệnh khác ngoài danh sách..."})
            ]}),
            dsTeachId==="__other__"&&(0,L.jsx)("input",{type:"text",className:"ds-v2-input mt-1.5",placeholder:"Nhập tên chẩn đoán chính xác...",value:dsTeachOther,onChange:e=>setDsTeachOther(e.target.value)})
          ]}),
          (0,L.jsxs)("div",{children:[
            (0,L.jsx)("label",{className:"block text-[11px] font-medium text-slate-700 mb-1",children:"Cơ sở xác nhận"}),
            (0,L.jsxs)("select",{className:"ds-v2-input",value:dsTeachBasis,onChange:e=>setDsTeachBasis(e.target.value),children:[
              ["Khám chuyên khoa Da liễu","Soi tươi KOH / Vi sinh","Sinh thiết mô bệnh học","Soi da Dermoscopy / Đèn Wood","Đáp ứng điều trị thực tế","Khác"].map(b=>(0,L.jsx)("option",{value:b,children:b},b))
            ]})
          ]})
        ]}),
        (0,L.jsxs)("div",{children:[
          (0,L.jsx)("label",{className:"block text-[11px] font-medium text-slate-700 mb-1",children:"Ghi chú kinh nghiệm lâm sàng cho App (tùy chọn)"}),
          (0,L.jsx)("input",{type:"text",className:"ds-v2-input",placeholder:"VD: Đã bôi corticoid làm mờ bờ vảy, soi KOH dương tính...",value:dsTeachPearl,onChange:e=>setDsTeachPearl(e.target.value)})
        ]}),
        (0,L.jsxs)("div",{className:"flex flex-wrap items-center justify-between gap-2",children:[
          (0,L.jsx)("button",{type:"button",disabled:dsTeachSaving,onClick:()=>void submitTeachApp(),className:"ds-v2-btn ds-v2-btn-off",children:dsTeachSaving?"⏳ Đang lưu tri thức...":"🧠 Xác nhận Chẩn đoán Chuẩn để App Học hỏi"}),
          dsLearnStats.totalCases>0&&(0,L.jsx)("span",{className:"text-[11px] text-emerald-800 font-medium",children:"Độ khớp máy chủ: App "+dsLearnStats.appAccuracyPct+"% · Gemini "+dsLearnStats.aiAccuracyPct+"%"})
        ]}),
        dsTeachMsg&&(0,L.jsx)("p",{className:"text-xs text-emerald-900 bg-white border border-emerald-200 rounded px-2.5 py-1.5",children:dsTeachMsg})
      ]})
    ]})
  ]}),
  !dsBlindMode&&(0,L.jsx)(Gy,{caseCode:d,analysis:Y,isLoading:U,analyzingMode:z,errorMessage:G,onRetry:()=>void(wn==="ai"?_u():Tl()),onCompareDisease:A=>{Qn(A),t("compare")},onOpenAtlasDisease:A=>{Qn(A),t("atlas")},onSaveToVault:()=>void zu(),onExportSummary:Ku,isSavedInVault:Gu})
]})
`;

html = replaceExact(
  html,
  '(0,L.jsx)("div",{className:"xl:col-span-7",children:(0,L.jsx)(Gy,{caseCode:d,analysis:Y,isLoading:U,analyzingMode:z,errorMessage:G,onRetry:()=>void(wn==="ai"?_u():Tl()),onCompareDisease:A=>{Qn(A),t("compare")},onOpenAtlasDisease:A=>{Qn(A),t("atlas")},onSaveToVault:()=>void zu(),onExportSummary:Ku,isSavedInVault:Gu})})',
  CO_LEARN_PANEL,
  'co-learn-panel'
);

// 9. Thêm Modal cài đặt Khóa Gemini cá nhân (không dùng type="password" để tránh trình duyệt tự điền mật khẩu admin)
const KEY_MODAL_JSX = `
dsKeyModal&&(0,L.jsx)("div",{className:"ds-v2-modal-backdrop",onClick:()=>setDsKeyModal(!1),children:(0,L.jsxs)("div",{className:"ds-v2-modal space-y-3",onClick:e=>e.stopPropagation(),children:[
  (0,L.jsx)("h3",{className:"text-base font-bold text-slate-900",children:"🔑 Khóa Gemini API Cá nhân (Tùy chọn)"}),
  (0,L.jsx)("p",{className:"text-xs text-slate-600 leading-relaxed",children:"Mặc định website đã dùng sẵn khóa Gemini của máy chủ (30 lượt/ngày). Nếu bạn muốn dùng không giới hạn hoặc chạy từ file HTML offline, có thể dán khóa Gemini cá nhân (AIza...) vào đây — chỉ lưu cục bộ trên trình duyệt của bạn."}),
  (0,L.jsx)("input",{type:"text",autoComplete:"off",spellCheck:!1,className:"ds-v2-input "+(dsShowKey?"":"ds-v2-key-masked"),placeholder:"AIzaSy...",value:dsUserKey,onChange:e=>setDsUserKey(e.target.value)}),
  (0,L.jsxs)("div",{className:"flex flex-wrap items-center justify-between gap-2 pt-1",children:[
    (0,L.jsx)("button",{type:"button",onClick:()=>setDsShowKey(s=>!s),className:"ds-v2-btn ds-v2-btn-ghost",children:dsShowKey?"🙈 Ẩn khóa":"👁️ Hiện khóa"}),
    (0,L.jsxs)("div",{className:"flex gap-2",children:[
      (0,L.jsx)("button",{type:"button",onClick:()=>{setDsUserKey("");window.__dsSetUserGeminiKey("");setDsKeyModal(!1);r("Đã xóa khóa Gemini cá nhân (quay về dùng khóa máy chủ).")},className:"ds-v2-btn ds-v2-btn-ghost",children:"Xóa khóa"}),
      (0,L.jsx)("button",{type:"button",onClick:()=>{window.__dsSetUserGeminiKey(dsUserKey);setDsKeyModal(!1);r(dsUserKey.trim()?"Đã lưu khóa Gemini cá nhân trên trình duyệt!":"Đã lưu cài đặt.")},className:"ds-v2-btn ds-v2-btn-both",children:"Lưu khóa"})
    ]})
  ]})
]})}),
dsLearnModal&&(0,L.jsx)("div",{className:"ds-v2-modal-backdrop",onClick:()=>setDsLearnModal(!1),children:(0,L.jsxs)("div",{className:"ds-v2-modal space-y-3",style:{maxWidth:"620px"},onClick:e=>e.stopPropagation(),children:[
  (0,L.jsxs)("div",{className:"flex items-center justify-between",children:[
    (0,L.jsx)("h3",{className:"text-base font-bold text-slate-900",children:"📚 Sổ Học hỏi của DermaSpec ("+dsLearnedList.length+" ca)"}),
    (0,L.jsx)("button",{type:"button",onClick:()=>setDsLearnModal(!1),className:"ds-v2-btn ds-v2-btn-ghost",children:"Đóng"})
  ]}),
  (0,L.jsx)("p",{className:"text-xs text-slate-600",children:"Các ca đã xác nhận chẩn đoán chuẩn (ẩn danh, không chứa ảnh) được dùng để hiệu chỉnh cả App Ngoại tuyến lẫn AI Gemini."}),
  (0,L.jsx)("div",{className:"max-h-72 overflow-y-auto divide-y divide-slate-200 border border-slate-200 rounded-lg",children:dsLearnedList.length===0?(0,L.jsx)("p",{className:"p-4 text-xs text-slate-500",children:"Chưa có ca nào được dạy. Hãy xác nhận chẩn đoán chuẩn ở ca bệnh hiện tại!"}):dsLearnedList.map((c,idx)=>(0,L.jsxs)("div",{className:"p-3 text-xs flex items-start justify-between gap-3",children:[
    (0,L.jsxs)("div",{className:"space-y-0.5",children:[
      (0,L.jsx)("div",{className:"font-bold text-emerald-900",children:"✓ "+c.confirmedDiseaseName+(c.confirmationBasis?" ("+c.confirmationBasis+")":"")}),
      (c.appTopName||c.aiTopName)&&(0,L.jsx)("div",{className:"text-slate-600",children:"App đoán: "+(c.appTopName||"—")+" · Gemini đoán: "+(c.aiTopName||"—")}),
      c.clinicalPearl&&(0,L.jsx)("div",{className:"text-slate-700 italic",children:"Lưu ý: "+c.clinicalPearl})
    ]}),
    c.localId&&(0,L.jsx)("button",{type:"button",onClick:()=>{window.__dsDeleteLearnedCase(c.localId);setDsLearnedList(window.__dsGetLearnedCases());},className:"text-red-600 hover:underline shrink-0",children:"Xóa cục bộ"})
  ]},idx))})
]})}),
`;

html = replaceExact(
  html,
  '(0,L.jsx)("footer",{className:"border-t border-slate-200 bg-white mt-8"',
  KEY_MODAL_JSX + '(0,L.jsx)("footer",{className:"border-t border-slate-200 bg-white mt-8"',
  'key-modal-before-footer'
);

// Mở khóa nút AI ở tab Tóc, tab Móng và nút AI cuối cột trái khi có dsUserKey
html = replaceExact(
  html,
  'n==="hair"&&(0,L.jsx)(lb,{isRunningStandaloneFile:a,serverAiInfo:Tn,',
  'n==="hair"&&(0,L.jsx)(lb,{isRunningStandaloneFile:a&&!dsUserKey,serverAiInfo:dsUserKey?{aiAvailable:!0,dailyLimitPerIp:999,remainingToday:999}:Tn,',
  'hair-userkey-unlock'
);
html = replaceExact(
  html,
  'n==="nails"&&(0,L.jsx)(Lb,{isRunningStandaloneFile:a,serverAiInfo:Tn,',
  'n==="nails"&&(0,L.jsx)(Lb,{isRunningStandaloneFile:a&&!dsUserKey,serverAiInfo:dsUserKey?{aiAvailable:!0,dailyLimitPerIp:999,remainingToday:999}:Tn,',
  'nails-userkey-unlock'
);
html = replaceExact(
  html,
  '!a&&Tn.aiAvailable&&(0,L.jsx)("div",{className:"space-y-1.5",children:(0,L.jsxs)("button",{type:"button",onClick:()=>void _u(),disabled:U||Tn.remainingToday<=0,',
  '((!a&&Tn.aiAvailable)||Boolean(dsUserKey))&&(0,L.jsx)("div",{className:"space-y-1.5",children:(0,L.jsxs)("button",{type:"button",onClick:()=>void _u(),disabled:U||(!dsUserKey&&Tn.remainingToday<=0),',
  'assess-bottom-ai-unlock'
);

// 10. Cập nhật nhãn số lượng cũ (30 bệnh -> 76 bệnh, 52 -> 98, 51 ảnh -> 97 ảnh)
html = html.replace(/30 b\\u1EC7nh da li\\u1EC5u & STI/g, '76 b\\u1EC7nh da li\\u1EC5u & STI');
html = html.replace(/30 b\\u1EC7nh da & STI/g, '76 b\\u1EC7nh da & STI');
html = html.replace(/30 \\u1EA3nh l\\xE2m s\\xE0ng chu\\u1EA9n/g, '97 \\u1EA3nh l\\xE2m s\\xE0ng chu\\u1EA9n');
html = html.replace(/51 \\u1EA3nh l\\xE2m s\\xE0ng chu\\u1EA9n/g, '97 \\u1EA3nh l\\xE2m s\\xE0ng chu\\u1EA9n');

// 11. Nạp /js/gemini-study.js trước </body>
html = replaceExact(
  html,
  '</body>',
  '  <script src="/js/gemini-study.js" defer></script>\r\n  </body>',
  'inject-gemini-study'
);

// 12. Kiểm tra cú pháp toàn bộ các thẻ <script> trước khi ghi file
const scriptMatches = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
console.log(`Đang kiểm tra cú pháp ${scriptMatches.length} khối <script>...`);
scriptMatches.forEach((m, idx) => {
  const code = m[1].trim();
  if (code) {
    new vm.Script(code, { filename: `dermaspec-script-${idx}.js` });
  }
});

const afterImgCount = (html.match(/data:image\//g) || []).length;
if (afterImgCount !== origImgCount) {
  throw new Error(`Số lượng ảnh base64 bị thay đổi (${origImgCount} -> ${afterImgCount})!`);
}

fs.writeFileSync(TARGET, html, 'utf8');
console.log(`✓ Đã nâng cấp thành công DermaSpec VN v2.0 (bảo toàn ${afterImgCount} ảnh base64, 0 lỗi cú pháp).`);
