const fs = require('fs');
const path = require('path');

const SRC_ROOT = 'c:\\Users\\phucl\\Desktop\\phác đồ';
const DST_PUBLIC_DIR = path.join(__dirname, '..', 'public', 'guidelines');
const OUT_JSON = path.join(__dirname, '..', 'data', 'guidelines.json');

const SPECIALTIES = [
  { id: 'da-lieu', name: 'Da liễu', folder: '01_Da_Lieu' },
  { id: 'tim-mach', name: 'Tim mạch', folder: '02_Tim_Mach' },
  { id: 'than', name: 'Thận – Tiết niệu', folder: '03_Than' },
  { id: 'tieu-hoa', name: 'Tiêu hóa – Gan mật', folder: '04_Tieu_Hoa' },
  { id: 'than-kinh', name: 'Thần kinh', folder: '05_Than_Kinh' },
  { id: 'ho-hap', name: 'Hô hấp', folder: '06_Ho_Hap' },
  { id: 'mien-dich-di-ung', name: 'Miễn dịch – Dị ứng', folder: '07_Mien_Dich_Di_Ung' }
];

const METADATA = {
  // 01_Da_Lieu
  'BYT_2023_4416_QD-BYT_Benh_Da_Lieu.pdf': {
    slug: 'byt-2023-4416-benh-da-lieu',
    title: 'Hướng dẫn chẩn đoán và điều trị các bệnh Da liễu',
    sourceType: 'byt',
    org: 'QĐ 4416/QĐ-BYT (06/12/2023)',
    year: 2023,
    sourceUrl: '',
    description: 'Phác đồ chính thức của Bộ Y tế Việt Nam về chẩn đoán và điều trị các bệnh lý da liễu thường gặp và chuyên sâu.'
  },
  '2025_EuroGuiDerm_Atopic_Eczema_Living_Update VN.pdf': {
    slug: 'euroguiderm-2025-viem-da-co-dia',
    title: 'Viêm da cơ địa (Atopic Eczema — Cập nhật liên tục)',
    sourceType: 'intl',
    org: 'EuroGuiDerm / EDF',
    year: 2025,
    sourceUrl: 'https://doi.org/10.1111/jdv.20639',
    description: 'Hướng dẫn Châu Âu cập nhật về liệu pháp toàn thân (thuốc ức chế miễn dịch, sinh học, JAKi) và nhóm bệnh nhân đặc biệt trong viêm da cơ địa.'
  },
  '2026_Spanish_Hidradenitis_Suppurativa_Guideline VN.pdf': {
    slug: 'spanish-2026-viem-tuyen-mo-hoi-mu',
    title: 'Viêm tuyến mồ hôi mủ (Hidradenitis Suppurativa)',
    sourceType: 'intl',
    org: 'Spanish HS Guideline',
    year: 2026,
    sourceUrl: 'https://zenodo.org/records/23419215',
    description: 'Hướng dẫn chẩn đoán, phân tầng mức độ nặng và điều trị nội khoa – sinh học – ngoại khoa bệnh viêm tuyến mồ hôi mủ.'
  },
  '2023_Worldwide_Vitiligo_Recommendations VN.pdf': {
    slug: 'worldwide-2023-bach-bien',
    title: 'Bạch biến (Vitiligo — Khuyến cáo đồng thuận toàn cầu)',
    sourceType: 'intl',
    org: 'Worldwide Vitiligo Task Force',
    year: 2023,
    sourceUrl: 'https://doi.org/10.1111/jdv.19451',
    description: 'Khuyến cáo quốc tế về đánh giá, thuốc bôi tại chỗ (TCS, TCI, ruxolitinib), quang trị liệu và điều trị duy trì bệnh bạch biến.'
  },
  '2021_EuroGuiDerm_Psoriasis_Vulgaris_Systemic VN.pdf': {
    slug: 'euroguiderm-2021-vay-nen-the-mang',
    title: 'Vảy nến thể mảng — Điều trị toàn thân',
    sourceType: 'intl',
    org: 'EuroGuiDerm / EDF',
    year: 2021,
    sourceUrl: 'https://doi.org/10.1111/jdv.16926',
    description: 'Hướng dẫn Châu Âu về chỉ định, lựa chọn, theo dõi thuốc toàn thân cổ điển và thuốc sinh học trong bệnh vảy nến thể mảng.'
  },

  // 02_Tim_Mach
  'BYT_2022_1857_QD-BYT_Suy_Tim_Cap_Man.pdf': {
    slug: 'byt-2022-1857-suy-tim-cap-man',
    title: 'Hướng dẫn chẩn đoán và điều trị suy tim cấp và mạn',
    sourceType: 'byt',
    org: 'QĐ 1857/QĐ-BYT (05/07/2022)',
    year: 2022,
    sourceUrl: '',
    description: 'Phác đồ Bộ Y tế Việt Nam về phân loại, chẩn đoán và xử trí suy tim cấp, suy tim mạn.'
  },
  '2024_ESC_Atrial_Fibrillation VN.pdf': {
    slug: 'esc-2024-rung-nhi',
    title: 'Rung nhĩ (Atrial Fibrillation)',
    sourceType: 'intl',
    org: 'ESC / EACTS',
    year: 2024,
    sourceUrl: 'https://doi.org/10.1093/eurheartj/ehae176',
    description: 'Hướng dẫn của Hội Tim mạch Châu Âu 2024 về quản lý rung nhĩ theo mô hình AF-CARE: bệnh đồng mắc, chống đông, kiểm soát nhịp/tần số.'
  },
  '2024_ESC_Chronic_Coronary_Syndromes VN.pdf': {
    slug: 'esc-2024-hoi-chung-mach-vanh-man',
    title: 'Hội chứng mạch vành mạn (CCS)',
    sourceType: 'intl',
    org: 'ESC',
    year: 2024,
    sourceUrl: 'https://doi.org/10.1093/eurheartj/ehae177',
    description: 'Hướng dẫn ESC 2024 về chẩn đoán hình ảnh, phân tầng nguy cơ, điều trị nội khoa và tái thông mạch vành trong hội chứng mạch vành mạn.'
  },
  '2025_ESC_Myocarditis_Pericarditis_Review VN.pdf': {
    slug: 'esc-2025-viem-co-tim-mang-ngoai-tim',
    title: 'Viêm cơ tim & Bệnh màng ngoài tim (CMR & ESC Review)',
    sourceType: 'intl',
    org: 'ESC / SCMR',
    year: 2025,
    sourceUrl: 'https://edoc.mdc-berlin.de/id/eprint/26472/',
    description: 'Tổng quan cập nhật ESC/SCMR 2025 về vai trò cộng hưởng từ tim và tiếp cận xử trí viêm cơ tim, viêm màng ngoài tim.'
  },

  // 03_Than
  'BYT_2024_2388_QD-BYT_Benh_Than_Man.pdf': {
    slug: 'byt-2024-2388-benh-than-man',
    title: 'Hướng dẫn chẩn đoán và điều trị bệnh thận mạn và một số bệnh lý thận',
    sourceType: 'byt',
    org: 'QĐ 2388/QĐ-BYT (12/08/2024)',
    year: 2024,
    sourceUrl: '',
    description: 'Phác đồ cập nhật 2024 của Bộ Y tế Việt Nam về sàng lọc, phân giai đoạn và điều trị bảo tồn bệnh thận mạn.'
  },
  'BYT_2015_3931_QD-BYT_Benh_Than_Tiet_Nieu.pdf': {
    slug: 'byt-2015-3931-benh-than-tiet-nieu',
    title: 'Hướng dẫn chẩn đoán và điều trị một số bệnh về thận – tiết niệu',
    sourceType: 'byt',
    org: 'QĐ 3931/QĐ-BYT (21/09/2015)',
    year: 2015,
    sourceUrl: '',
    description: 'Phác đồ Bộ Y tế Việt Nam về chẩn đoán và điều trị các bệnh lý cầu thận, nhiễm khuẩn tiết niệu và suy thận.'
  },
  '2026_KDIGO_Anemia_in_CKD VN.pdf': {
    slug: 'kdigo-2026-thieu-mau-benh-than-man',
    title: 'Thiếu máu trong Bệnh thận mạn (Anemia in CKD)',
    sourceType: 'intl',
    org: 'KDIGO',
    year: 2026,
    sourceUrl: 'https://kdigo.org/guidelines/anemia-in-ckd/',
    description: 'Hướng dẫn KDIGO 2026 về chẩn đoán thiếu máu, bổ sung sắt, ESA và thuốc ức chế HIF-PHI ở bệnh nhân bệnh thận mạn.'
  },
  '2025_KDIGO_ADPKD VN.pdf': {
    slug: 'kdigo-2025-benh-than-da-nang-adpkd',
    title: 'Bệnh thận đa nang di truyền trội (ADPKD)',
    sourceType: 'intl',
    org: 'KDIGO',
    year: 2025,
    sourceUrl: 'https://kdigo.org/guidelines/autosomal-dominant-polycystic-kidney-disease-adpkd/',
    description: 'Hướng dẫn KDIGO 2025 về chẩn đoán hình ảnh, di truyền học, tolvaptan và quản lý biến chứng ngoài thận của ADPKD.'
  },
  '2025_KDIGO_IgA_Nephropathy_IgAV VN.pdf': {
    slug: 'kdigo-2025-benh-than-iga-igav',
    title: 'Bệnh thận IgA & Viêm mạch IgA',
    sourceType: 'intl',
    org: 'KDIGO',
    year: 2025,
    sourceUrl: 'https://kdigo.org/guidelines/iga-nephropathy/',
    description: 'Hướng dẫn KDIGO 2025 về phân tầng nguy cơ tiến triển, điều trị hỗ trợ tối ưu và liệu pháp ức chế miễn dịch trong bệnh thận IgA.'
  },
  '2024_KDIGO_CKD_Evaluation_Management VN.pdf': {
    slug: 'kdigo-2024-benh-than-man-ckd',
    title: 'Đánh giá và Quản lý Bệnh thận mạn (CKD)',
    sourceType: 'intl',
    org: 'KDIGO',
    year: 2024,
    sourceUrl: 'https://kdigo.org/guidelines/ckd-evaluation-and-management/',
    description: 'Hướng dẫn KDIGO 2024 về phân loại CGA, SGLT2i, finerenone, kiểm soát huyết áp và phòng ngừa tiến triển bệnh thận mạn.'
  },
  '2024_KDIGO_Lupus_Nephritis VN.pdf': {
    slug: 'kdigo-2024-viem-than-lupus',
    title: 'Viêm thận Lupus (Lupus Nephritis)',
    sourceType: 'intl',
    org: 'KDIGO',
    year: 2024,
    sourceUrl: 'https://kdigo.org/guidelines/lupus-nephritis/',
    description: 'Hướng dẫn KDIGO 2024 về sinh thiết thận, phác đồ tấn công – duy trì và các thuốc sinh học/CNI mới trong viêm thận lupus.'
  },

  // 04_Tieu_Hoa
  'BYT_2021_2065_QD-BYT_Viem_Gan_Virus_C.pdf': {
    slug: 'byt-2021-2065-viem-gan-virus-c',
    title: 'Hướng dẫn chẩn đoán, điều trị bệnh viêm gan vi rút C',
    sourceType: 'byt',
    org: 'QĐ 2065/QĐ-BYT (29/04/2021)',
    year: 2021,
    sourceUrl: '',
    description: 'Phác đồ Bộ Y tế Việt Nam về sàng lọc, xét nghiệm khẳng định và điều trị DAA bệnh viêm gan vi rút C.'
  },
  'BYT_2020_3129_QD-BYT_Ung_Thu_Bieu_Mo_Te_Bao_Gan.pdf': {
    slug: 'byt-2020-3129-ung-thu-bieu-mo-te-bao-gan',
    title: 'Hướng dẫn chẩn đoán và điều trị ung thư biểu mô tế bào gan',
    sourceType: 'byt',
    org: 'QĐ 3129/QĐ-BYT (17/07/2020)',
    year: 2020,
    sourceUrl: '',
    description: 'Phác đồ Bộ Y tế Việt Nam về chẩn đoán hình ảnh, phân giai đoạn BCLC và điều trị đa mô thức HCC.'
  },
  'BYT_2019_3310_QD-BYT_Viem_Gan_Virus_B.pdf': {
    slug: 'byt-2019-3310-viem-gan-virus-b',
    title: 'Hướng dẫn chẩn đoán, điều trị bệnh viêm gan vi rút B',
    sourceType: 'byt',
    org: 'QĐ 3310/QĐ-BYT (29/07/2019)',
    year: 2019,
    sourceUrl: '',
    description: 'Phác đồ Bộ Y tế Việt Nam về chỉ định điều trị kháng virus (tenofovir, entecavir), theo dõi và dự phòng lây truyền mẹ con.'
  },
  '2025_BSG_Inflammatory_Bowel_Disease VN.pdf': {
    slug: 'bsg-2025-benh-ruot-viem-ibd',
    title: 'Bệnh ruột viêm (IBD — Viêm loét đại tràng & Bệnh Crohn)',
    sourceType: 'intl',
    org: 'BSG / Gut',
    year: 2025,
    sourceUrl: 'https://eprints.whiterose.ac.uk/id/eprint/241929/',
    description: 'Hướng dẫn Hội Tiêu hóa Anh (BSG) 2025 về chẩn đoán, điều trị nội khoa – sinh học – phân tử nhỏ và phẫu thuật bệnh IBD.'
  },
  '2025_BSG_Colorectal_Surveillance_IBD VN.pdf': {
    slug: 'bsg-2025-tam-soat-ung-thu-dai-truc-trang-ibd',
    title: 'Tầm soát ung thư đại trực tràng ở bệnh nhân IBD',
    sourceType: 'intl',
    org: 'BSG / Gut',
    year: 2025,
    sourceUrl: 'https://knowledge.lancashire.ac.uk/id/eprint/55502/',
    description: 'Hướng dẫn BSG 2025 về khoảng cách nội soi tầm soát, nhuộm sắc tố và xử trí loạn sản ở bệnh nhân viêm ruột mạn tính.'
  },
  '2022_Acute_Pancreatitis_Diagnosis_Treatment VN.pdf': {
    slug: 'drugs-2022-viem-tuy-cap',
    title: 'Viêm tụy cấp — Chẩn đoán và Điều trị',
    sourceType: 'intl',
    org: 'Drugs OA Review',
    year: 2022,
    sourceUrl: 'https://doi.org/10.1007/s40265-022-01766-4',
    description: 'Tổng quan thực hành về hồi sức dịch, dinh dưỡng sớm, giảm đau và xử trí biến chứng tại chỗ/toàn thân trong viêm tụy cấp.'
  },

  // 05_Than_Kinh
  'BYT_2020_5331_QD-BYT_Dot_Quy_Nao.pdf': {
    slug: 'byt-2020-5331-dot-quy-nao',
    title: 'Hướng dẫn chẩn đoán và xử trí đột quỵ não',
    sourceType: 'byt',
    org: 'QĐ 5331/QĐ-BYT (23/12/2020)',
    year: 2020,
    sourceUrl: '',
    description: 'Phác đồ Bộ Y tế Việt Nam về cấp cứu đột quỵ thiếu máu não, xuất huyết não, tiêu sợi huyết và lấy huyết khối cơ học.'
  },
  '2025_EAN_Guidelines_Summary VN.pdf': {
    slug: 'ean-2025-cap-nhat-guideline-than-kinh',
    title: 'Cập nhật Guideline Thần kinh mới 2025',
    sourceType: 'intl',
    org: 'EAN / EMJ',
    year: 2025,
    sourceUrl: 'https://doi.org/10.33590/emjneurol/ygzf5316',
    description: 'Tổng hợp các hướng dẫn thực hành lâm sàng mới nhất của Viện Hàn lâm Thần kinh học Châu Âu (EAN) 2025.'
  },
  '2024_DGN_Parkinsons_Disease VN.pdf': {
    slug: 'dgn-2024-benh-parkinson',
    title: 'Bệnh Parkinson — Chẩn đoán và Điều trị',
    sourceType: 'intl',
    org: 'DGN',
    year: 2024,
    sourceUrl: 'https://doi.org/10.1186/s42466-024-00325-4',
    description: 'Hướng dẫn Hội Thần kinh Đức (DGN) 2024 về tiêu chuẩn chẩn đoán, điều trị triệu chứng vận động – ngoài vận động và kích thích não sâu.'
  },
  '2024_SENSE_EAN_Status_Epilepticus VN.pdf': {
    slug: 'ean-2024-trang-thai-dong-kinh',
    title: 'Trạng thái động kinh (Status Epilepticus)',
    sourceType: 'intl',
    org: 'SENSE / EAN',
    year: 2024,
    sourceUrl: 'https://doi.org/10.1186/s12883-023-03505-y',
    description: 'Hướng dẫn xử trí cấp cứu trạng thái động kinh co giật và không co giật qua các bậc benzodiazepine, thuốc chống động kinh và gây mê.'
  },
  '2022_EHF_Migraine_Monoclonal_Antibodies VN.pdf': {
    slug: 'ehf-2022-migraine-khang-the-don-dong',
    title: 'Đau nửa đầu (Migraine) — Kháng thể đơn dòng kháng CGRP',
    sourceType: 'intl',
    org: 'EHF',
    year: 2022,
    sourceUrl: 'https://doi.org/10.1186/s10194-022-01431-x',
    description: 'Hướng dẫn Liên đoàn Đau đầu Châu Âu về chỉ định, hiệu quả và thời gian điều trị dự phòng migraine bằng kháng thể đơn dòng CGRP.'
  },

  // 06_Ho_Hap
  'BYT_2023_2767_QD-BYT_COPD.pdf': {
    slug: 'byt-2023-2767-copd',
    title: 'Hướng dẫn chẩn đoán và điều trị bệnh phổi tắc nghẽn mạn tính (COPD)',
    sourceType: 'byt',
    org: 'QĐ 2767/QĐ-BYT (04/07/2023)',
    year: 2023,
    sourceUrl: '',
    description: 'Phác đồ Bộ Y tế Việt Nam 2023 về đánh giá ABE, điều trị duy trì thuốc giãn phế quản/ICS và xử trí đợt cấp COPD.'
  },
  'BYT_2020_4815_QD-BYT_Viem_Phoi_Cong_Dong.pdf': {
    slug: 'byt-2020-4815-viem-phoi-cong-dong',
    title: 'Hướng dẫn chẩn đoán và điều trị viêm phổi mắc phải cộng đồng ở người lớn',
    sourceType: 'byt',
    org: 'QĐ 4815/QĐ-BYT (20/11/2020)',
    year: 2020,
    sourceUrl: '',
    description: 'Phác đồ Bộ Y tế Việt Nam về phân tầng CURB-65/PSI và lựa chọn kháng sinh kinh nghiệm trong viêm phổi cộng đồng.'
  },
  'BYT_2020_1851_QD-BYT_Hen_Phe_Quan.pdf': {
    slug: 'byt-2020-1851-hen-phe-quan',
    title: 'Hướng dẫn chẩn đoán và điều trị hen phế quản người lớn và trẻ em ≥ 12 tuổi',
    sourceType: 'byt',
    org: 'QĐ 1851/QĐ-BYT (24/04/2020)',
    year: 2020,
    sourceUrl: '',
    description: 'Phác đồ Bộ Y tế Việt Nam về chẩn đoán, bậc điều trị hen, xử trí cơn hen cấp và giáo dục sử dụng bình xịt định liều.'
  },
  '2026_GOLD_COPD_Report VN.pdf': {
    slug: 'gold-2026-copd-bao-cao-toan-van',
    title: 'COPD — Báo cáo toàn văn GOLD 2026',
    sourceType: 'intl',
    org: 'GOLD',
    year: 2026,
    sourceUrl: 'https://goldcopd.org/2026-gold-report/',
    description: 'Chiến lược toàn cầu GOLD 2026 (bản toàn văn tiếng Việt) về chẩn đoán, phòng ngừa và quản lý bệnh phổi tắc nghẽn mạn tính.'
  },
  '2026_GOLD_COPD_Pocket_Guide VN.pdf': {
    slug: 'gold-2026-copd-so-tay-bo-tui',
    title: 'COPD — Sổ tay bỏ túi GOLD 2026',
    sourceType: 'intl',
    org: 'GOLD',
    year: 2026,
    sourceUrl: 'https://goldcopd.org/2026-gold-report/',
    description: 'Tóm tắt thực hành nhanh GOLD 2026 về lưu đồ chẩn đoán, phân nhóm ABE, lựa chọn thuốc hít và xử trí đợt cấp.'
  },
  '2026_GINA_Asthma_Summary_Guide VN.pdf': {
    slug: 'gina-2026-hen-phe-quan-tom-tat',
    title: 'Hen phế quản — Hướng dẫn tóm tắt GINA 2026',
    sourceType: 'intl',
    org: 'GINA',
    year: 2026,
    sourceUrl: 'https://ginasthma.org/2026-gina-summary-guide/',
    description: 'Hướng dẫn GINA 2026 về chiến lược điều trị hen theo Track 1 (ICS-formoterol) và Track 2, hen nặng và cơn hen kịch phát.'
  },
  '2026_ERS_Adult_Bronchiectasis VN.pdf': {
    slug: 'ers-2026-gian-phe-quan-nguoi-lon',
    title: 'Giãn phế quản ở người lớn',
    sourceType: 'intl',
    org: 'ERS',
    year: 2026,
    sourceUrl: 'https://doi.org/10.1183/13993003.01126-2025',
    description: 'Hướng dẫn Hội Hô hấp Châu Âu (ERS) 2026 về tìm nguyên nhân, tiệt trừ Pseudomonas, dẫn lưu đờm và kháng sinh dài ngày.'
  },
  '2023_ERS_ESICM_ESCMID_ALAT_Severe_CAP VN.pdf': {
    slug: 'ers-2023-viem-phoi-cong-dong-nang',
    title: 'Viêm phổi cộng đồng nặng (Severe CAP)',
    sourceType: 'intl',
    org: 'ERS / ESICM / ESCMID / ALAT',
    year: 2023,
    sourceUrl: 'https://doi.org/10.1183/13993003.00735-2022',
    description: 'Hướng dẫn quốc tế về chẩn đoán vi sinh nhanh, kháng sinh phối hợp, corticoid và hỗ trợ hô hấp trong viêm phổi cộng đồng nặng.'
  },
  '2022_ESC_ERS_Pulmonary_Hypertension VN.pdf': {
    slug: 'esc-ers-2022-tang-ap-dong-mach-phoi',
    title: 'Tăng áp động mạch phổi',
    sourceType: 'intl',
    org: 'ESC / ERS',
    year: 2022,
    sourceUrl: 'https://doi.org/10.1183/13993003.00879-2022',
    description: 'Hướng dẫn ESC/ERS về chẩn đoán thông tim phải, phân nhóm lâm sàng, phân tầng nguy cơ và điều trị đích tăng áp phổi.'
  },

  // 07_Mien_Dich_Di_Ung
  'BYT_2017_51_TT-BYT_Phan_Ve.pdf': {
    slug: 'byt-2017-51-tt-phan-ve',
    title: 'Hướng dẫn phòng, chẩn đoán và xử trí phản vệ',
    sourceType: 'byt',
    org: 'Thông tư 51/2017/TT-BYT (29/12/2017)',
    year: 2017,
    sourceUrl: '',
    description: 'Văn bản quy phạm của Bộ Y tế Việt Nam về phân độ phản vệ, phác đồ cấp cứu Adrenalin tiêm bắp và hộp thuốc cấp cứu phản vệ.'
  },
  'BYT_2014_3942_QD-BYT_Di_Ung_Mien_Dich_Lam_Sang.pdf': {
    slug: 'byt-2014-3942-di-ung-mien-dich-lam-sang',
    title: 'Hướng dẫn chẩn đoán và điều trị các bệnh về dị ứng – miễn dịch lâm sàng',
    sourceType: 'byt',
    org: 'QĐ 3942/QĐ-BYT (02/10/2014)',
    year: 2014,
    sourceUrl: '',
    description: 'Phác đồ Bộ Y tế Việt Nam về tiếp cận và điều trị các bệnh lý dị ứng và tự miễn thường gặp.'
  },
  '2026_EAACI_Drug_Excipients_Hypersensitivity VN.pdf': {
    slug: 'eaaci-2026-qua-man-ta-duoc-thuoc',
    title: 'Quá mẫn với tá dược thuốc',
    sourceType: 'intl',
    org: 'EAACI',
    year: 2026,
    sourceUrl: 'https://findresearcher.sdu.dk/ws/files/314156186/',
    description: 'Tài liệu đồng thuận EAACI 2026 về nhận diện, test da và xử trí phản ứng quá mẫn liên quan đến tá dược (PEG, polysorbate...).'
  },
  '2024_Anaphylaxis_Guidelines_Update VN.pdf': {
    slug: 'eaaci-2024-cap-nhat-xu-tri-phan-ve',
    title: 'Cập nhật xử trí Phản vệ trong các guideline gần đây',
    sourceType: 'intl',
    org: 'Eur Ann Allergy Clin Immunol',
    year: 2024,
    sourceUrl: 'https://www.eurannallergyimm.com/',
    description: 'Tổng quan cập nhật 2024 về tiêu chuẩn chẩn đoán, đường dùng epinephrine và theo dõi sau phản vệ từ các hiệp hội quốc tế.'
  },
  '2023_EAACI_ENDA_Drug_Provocation_Testing VN.pdf': {
    slug: 'eaaci-2023-test-kich-thich-thuoc',
    title: 'Test kích thích thuốc (Drug Provocation Testing)',
    sourceType: 'intl',
    org: 'EAACI / ENDA',
    year: 2023,
    sourceUrl: 'https://access.archive-ouverte.unige.ch/',
    description: 'Hướng dẫn EAACI/ENDA về chỉ định, chống chỉ định, quy trình an toàn và diễn giải kết quả test kích thích thuốc.'
  },
  '2022_EAACI_Urticaria_International VN.pdf': {
    slug: 'eaaci-2022-may-day-man-tinh',
    title: 'Mày đay mạn tính (Urticaria — Đồng thuận quốc tế)',
    sourceType: 'intl',
    org: 'EAACI / GA²LEN / EuroGuiDerm / APAAACI',
    year: 2022,
    sourceUrl: 'https://doi.org/10.1111/all.15090',
    description: 'Hướng dẫn quốc tế về chẩn đoán, thang điểm UAS7/UCT và phác đồ bậc thang kháng histamin H1 – omalizumab – ciclosporin.'
  },
  '2022_WAO_EAACI_Hereditary_Angioedema VN.pdf': {
    slug: 'wao-eaaci-2022-phu-mach-di-truyen',
    title: 'Phù mạch di truyền (HAE)',
    sourceType: 'intl',
    org: 'WAO / EAACI',
    year: 2022,
    sourceUrl: 'https://doi.org/10.1111/all.15214',
    description: 'Hướng dẫn WAO/EAACI về chẩn đoán thiếu hụt C1-INH, điều trị cơn cấp và dự phòng dài hạn phù mạch di truyền.'
  }
};

function run() {
  if (!fs.existsSync(SRC_ROOT)) {
    console.error('Source folder not found:', SRC_ROOT);
    process.exit(1);
  }
  fs.mkdirSync(DST_PUBLIC_DIR, { recursive: true });
  fs.mkdirSync(path.dirname(OUT_JSON), { recursive: true });

  const items = [];
  const seenSrc = new Set();

  for (const spec of SPECIALTIES) {
    const srcFolder = path.join(SRC_ROOT, spec.folder);
    const dstFolder = path.join(DST_PUBLIC_DIR, spec.folder);
    fs.mkdirSync(dstFolder, { recursive: true });

    const files = fs.readdirSync(srcFolder).filter(f => f.endsWith(' VN.pdf') || f.startsWith('BYT_')).sort();
    for (const origName of files) {
      seenSrc.add(origName);
      const meta = METADATA[origName];
      if (!meta) {
        throw new Error(`Missing metadata mapping for: ${origName}`);
      }
      const cleanName = origName.endsWith(' VN.pdf')
        ? origName.replace(/ VN\.pdf$/, '-VN.pdf')
        : origName;
      const srcFile = path.join(srcFolder, origName);
      const dstFile = path.join(dstFolder, cleanName);

      fs.copyFileSync(srcFile, dstFile);
      const stat = fs.statSync(dstFile);

      items.push({
        slug: meta.slug,
        title: meta.title,
        specialty: spec.id,
        specialtyName: spec.name,
        sourceType: meta.sourceType,
        org: meta.org,
        year: meta.year,
        sizeBytes: stat.size,
        sizeMb: Number((stat.size / (1024 * 1024)).toFixed(2)),
        fileName: cleanName,
        pdfPath: `/guidelines/${spec.folder}/${cleanName}`,
        sourceUrl: meta.sourceUrl || '',
        description: meta.description
      });
    }
  }

  for (const key of Object.keys(METADATA)) {
    if (!seenSrc.has(key)) {
      throw new Error(`Metadata key not found on disk: ${key}`);
    }
  }

  const out = {
    updatedAt: new Date().toISOString().slice(0, 10),
    specialties: SPECIALTIES,
    items
  };
  fs.writeFileSync(OUT_JSON, JSON.stringify(out, null, 2) + '\n', 'utf8');

  const intlCount = items.filter(i => i.sourceType === 'intl').length;
  const bytCount = items.filter(i => i.sourceType === 'byt').length;
  console.log(`Prepared ${items.length} guidelines (${intlCount} intl, ${bytCount} byt) -> ${OUT_JSON}`);
}

run();
