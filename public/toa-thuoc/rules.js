// Bộ quy tắc biên soạn sẵn (ưu tiên da liễu). Tên hoạt chất theo INN tiếng Anh, viết thường.
// Mỗi quy tắc cần được BS duyệt lại trước khi dùng chính thức.
// level: 4 = Chống chỉ định, 3 = Nặng, 2 = Trung bình, 1 = Nhẹ
window.DRUG_GROUPS = {
  tetracycline: ["doxycycline", "minocycline", "tetracycline", "lymecycline", "oxytetracycline"],
  systemic_retinoid: ["isotretinoin", "acitretin", "alitretinoin"],
  azole_strong: ["itraconazole", "ketoconazole", "posaconazole", "voriconazole"],
  azole: ["itraconazole", "ketoconazole", "posaconazole", "voriconazole", "fluconazole"],
  macrolide_strong: ["clarithromycin", "erythromycin"],
  macrolide: ["clarithromycin", "erythromycin", "azithromycin", "roxithromycin", "spiramycin"],
  statin_3a4: ["simvastatin", "lovastatin"],
  statin: ["simvastatin", "lovastatin", "atorvastatin", "rosuvastatin", "pravastatin", "fluvastatin", "pitavastatin"],
  nsaid: ["ibuprofen", "diclofenac", "meloxicam", "naproxen", "piroxicam", "celecoxib", "etoricoxib", "ketoprofen", "indomethacin", "aceclofenac", "acetylsalicylic acid", "aspirin"],
  corticosteroid_systemic: ["prednisolone", "prednisone", "methylprednisolone", "dexamethasone", "betamethasone", "hydrocortisone", "triamcinolone", "deflazacort"],
  antihistamine_h1: ["cetirizine", "levocetirizine", "loratadine", "desloratadine", "fexofenadine", "bilastine", "rupatadine", "ebastine", "chlorpheniramine", "chlorphenamine", "hydroxyzine", "diphenhydramine", "promethazine", "cyproheptadine", "clemastine", "alimemazine", "ketotifen"],
  ppi: ["omeprazole", "esomeprazole", "lansoprazole", "pantoprazole", "rabeprazole"],
  polyvalent_cation: ["aluminium hydroxide", "aluminum hydroxide", "magnesium hydroxide", "calcium carbonate", "ferrous sulfate", "ferrous fumarate", "iron", "zinc", "calcium", "magnesium"],
  penicillin: ["amoxicillin", "ampicillin", "penicillin", "benzylpenicillin", "phenoxymethylpenicillin", "cloxacillin", "piperacillin"],
  k_raising: ["potassium chloride", "potassium", "enalapril", "lisinopril", "perindopril", "captopril", "ramipril", "losartan", "valsartan", "irbesartan", "telmisartan"],
  xanthine_oxidase_inhibitor: ["allopurinol", "febuxostat"],
  thiopurine: ["azathioprine", "mercaptopurine"],
  cyp2d6_substrate_ti: ["metoprolol", "amitriptyline", "nortriptyline", "imipramine", "desipramine", "propafenone", "flecainide"],
  qt_prolonging: ["domperidone", "hydroxychloroquine", "chloroquine", "azithromycin", "clarithromycin", "erythromycin", "levofloxacin", "moxifloxacin", "ondansetron", "haloperidol", "amiodarone"],
  sedative_cns: ["diazepam", "alprazolam", "lorazepam", "clonazepam", "zolpidem", "tramadol", "codeine", "morphine", "gabapentin", "pregabalin"]
};

window.GROUP_LABEL = {
  tetracycline: "Tetracycline", systemic_retinoid: "Retinoid toàn thân", azole: "Kháng nấm azole",
  macrolide: "Macrolide", statin: "Statin", nsaid: "NSAID", corticosteroid_systemic: "Corticoid toàn thân",
  antihistamine_h1: "Kháng histamin H1", ppi: "Ức chế bơm proton", penicillin: "Penicillin"
};

// Nhóm dùng để cảnh báo TRÙNG NHÓM ĐIỀU TRỊ
window.DUP_GROUPS = ["tetracycline", "systemic_retinoid", "azole", "macrolide", "statin", "nsaid", "corticosteroid_systemic", "antihistamine_h1", "ppi"];

window.LOCAL_RULES = [
  { a: ["isotretinoin"], b: ["@tetracycline"], level: 4, mech: "Cả hai đều gây tăng áp lực nội sọ lành tính (giả u não).", manage: "Không phối hợp. Ngưng tetracycline trước khi dùng isotretinoin.", src: "Nhãn isotretinoin (FDA)" },
  { a: ["isotretinoin", "acitretin"], b: ["vitamin a", "retinol"], level: 4, mech: "Cộng độc tính, gây ngộ độc vitamin A.", manage: "Không bổ sung vitamin A khi dùng retinoid toàn thân.", src: "Nhãn isotretinoin, acitretin (FDA)" },
  { a: ["acitretin"], b: ["@tetracycline"], level: 4, mech: "Tăng áp lực nội sọ.", manage: "Chống chỉ định phối hợp.", src: "Nhãn acitretin (FDA)" },
  { a: ["acitretin"], b: ["methotrexate"], level: 4, mech: "Tăng nguy cơ viêm gan, độc gan.", manage: "Chống chỉ định phối hợp.", src: "Nhãn acitretin (FDA)" },
  { a: ["isotretinoin"], b: ["norethisterone", "norethindrone", "desogestrel", "levonorgestrel"], level: 2, mech: "Viên chỉ chứa progestin liều thấp có thể không đủ tin cậy để tránh thai.", manage: "Dùng biện pháp tránh thai hiệu quả cao, phối hợp 2 biện pháp theo chương trình phòng tránh thai của isotretinoin.", src: "Nhãn isotretinoin (FDA)" },
  { a: ["methotrexate"], b: ["trimethoprim", "sulfamethoxazole", "co-trimoxazole"], level: 3, mech: "Cộng tác dụng kháng folate, giảm thải methotrexate. Nguy cơ ức chế tủy, giảm toàn bộ dòng tế bào máu.", manage: "Tránh phối hợp, kể cả với methotrexate liều thấp.", src: "Nhãn methotrexate (FDA)" },
  { a: ["methotrexate"], b: ["@nsaid"], level: 3, mech: "NSAID giảm thải methotrexate qua thận, tăng độc tính (tủy, thận, tiêu hóa).", manage: "Rất nặng với methotrexate liều cao. Với liều thấp trong vảy nến/viêm khớp: thận trọng, theo dõi công thức máu và chức năng thận.", src: "Nhãn methotrexate (FDA)" },
  { a: ["methotrexate"], b: ["@penicillin"], level: 2, mech: "Penicillin giảm thải methotrexate qua thận.", manage: "Theo dõi độc tính methotrexate.", src: "Nhãn methotrexate (FDA)" },
  { a: ["methotrexate"], b: ["@ppi"], level: 2, mech: "PPI có thể làm tăng và kéo dài nồng độ methotrexate, chủ yếu ở liều cao.", manage: "Cân nhắc ngưng PPI tạm thời khi dùng methotrexate liều cao.", src: "Nhãn methotrexate (FDA)" },
  { a: ["@azole_strong"], b: ["@statin_3a4"], level: 4, mech: "Ức chế mạnh CYP3A4 làm tăng mạnh nồng độ statin, nguy cơ tiêu cơ vân.", manage: "Chống chỉ định. Tạm ngưng statin trong đợt kháng nấm, hoặc đổi sang statin không chuyển hóa qua CYP3A4.", src: "Nhãn itraconazole, simvastatin (FDA)" },
  { a: ["@macrolide_strong"], b: ["@statin_3a4"], level: 4, mech: "Ức chế CYP3A4, nguy cơ tiêu cơ vân.", manage: "Chống chỉ định. Tạm ngưng statin hoặc dùng azithromycin.", src: "Nhãn simvastatin (FDA)" },
  { a: ["itraconazole", "clarithromycin"], b: ["atorvastatin"], level: 3, mech: "Ức chế CYP3A4 làm tăng nồng độ atorvastatin, tăng nguy cơ bệnh cơ/tiêu cơ vân.", manage: "Không dùng quá 20 mg atorvastatin/ngày khi phối hợp; theo dõi đau cơ.", src: "Nhãn atorvastatin (FDA)" },
  { a: ["@azole_strong"], b: ["midazolam", "triazolam", "alprazolam"], level: 4, mech: "Tăng mạnh nồng độ benzodiazepin, gây an thần kéo dài, suy hô hấp.", manage: "Chống chỉ định với midazolam uống và triazolam. Thận trọng với alprazolam.", src: "Nhãn itraconazole, ketoconazole (FDA)" },
  { a: ["@azole_strong", "@macrolide_strong"], b: ["domperidone"], level: 4, mech: "Ức chế CYP3A4 làm tăng domperidone, kéo dài QT, nguy cơ loạn nhịp.", manage: "Chống chỉ định phối hợp.", src: "Tóm tắt đặc tính sản phẩm domperidone (EMA)" },
  { a: ["clarithromycin"], b: ["colchicine"], level: 3, mech: "Ức chế CYP3A4/P-gp làm tăng độc tính colchicine, có thể tử vong.", manage: "Tránh phối hợp. Chống chỉ định nếu suy gan hoặc suy thận.", src: "Nhãn colchicine (FDA)" },
  { a: ["terbinafine"], b: ["@cyp2d6_substrate_ti"], level: 2, mech: "Terbinafine ức chế CYP2D6, làm tăng nồng độ thuốc chuyển hóa qua CYP2D6.", manage: "Theo dõi tác dụng phụ, cân nhắc giảm liều thuốc phối hợp.", src: "Nhãn terbinafine (FDA)" },
  { a: ["cyclosporine", "ciclosporin"], b: ["simvastatin", "lovastatin"], level: 4, mech: "Tăng nồng độ statin, nguy cơ bệnh cơ hoặc tiêu cơ vân.", manage: "Chống chỉ định.", src: "Nhãn simvastatin (FDA)" },
  { a: ["cyclosporine", "ciclosporin"], b: ["@azole", "@macrolide_strong"], level: 3, mech: "Ức chế CYP3A4 làm tăng nồng độ cyclosporine, gây độc thận.", manage: "Theo dõi nồng độ cyclosporine và creatinin, chỉnh liều.", src: "Nhãn cyclosporine (FDA)" },
  { a: ["cyclosporine", "ciclosporin"], b: ["@nsaid"], level: 2, mech: "Cộng độc tính thận.", manage: "Theo dõi creatinin.", src: "Nhãn cyclosporine (FDA)" },
  { a: ["cyclosporine", "ciclosporin", "spironolactone"], b: ["@k_raising"], level: 3, mech: "Tăng kali máu.", manage: "Theo dõi kali máu. Tránh bổ sung kali.", src: "Nhãn cyclosporine, spironolactone (FDA)" },
  { a: ["@corticosteroid_systemic"], b: ["@nsaid"], level: 2, mech: "Tăng nguy cơ loét và xuất huyết tiêu hóa.", manage: "Cân nhắc bảo vệ dạ dày (PPI), dùng thời gian ngắn nhất.", src: "Nhãn prednisolone; khuyến cáo chung" },
  { a: ["@thiopurine"], b: ["@xanthine_oxidase_inhibitor"], level: 4, mech: "Ức chế xanthine oxidase làm tích lũy thiopurine, gây ức chế tủy nặng.", manage: "Chống chỉ định với febuxostat. Với allopurinol: tránh, hoặc giảm liều azathioprine còn 1/3–1/4 và theo dõi sát công thức máu.", src: "Nhãn azathioprine, febuxostat (FDA)" },
  { a: ["dapsone"], b: ["trimethoprim"], level: 2, mech: "Tăng nồng độ cả hai thuốc, tăng methemoglobin.", manage: "Theo dõi methemoglobin và công thức máu.", src: "Nhãn dapsone (FDA)" },
  { a: ["dapsone"], b: ["rifampicin", "rifampin"], level: 2, mech: "Cảm ứng enzym làm giảm nồng độ dapsone.", manage: "Có thể cần chỉnh liều.", src: "Nhãn dapsone (FDA)" },
  { a: ["@tetracycline"], b: ["@polyvalent_cation"], level: 2, mech: "Tạo phức chelat, giảm hấp thu tetracycline.", manage: "Uống cách xa ít nhất 2–3 giờ.", src: "Nhãn doxycycline (FDA)" },
  { a: ["griseofulvin"], b: ["warfarin"], level: 2, mech: "Cảm ứng enzym làm giảm tác dụng warfarin.", manage: "Theo dõi INR.", src: "Nhãn griseofulvin (FDA)" },
  { a: ["griseofulvin"], b: ["ethinylestradiol", "levonorgestrel", "desogestrel", "norethisterone"], level: 2, mech: "Giảm hiệu quả thuốc tránh thai nội tiết.", manage: "Dùng thêm biện pháp tránh thai khác.", src: "Nhãn griseofulvin (FDA)" },
  { a: ["hydroxychloroquine"], b: ["@qt_prolonging"], level: 3, mech: "Cộng tác dụng kéo dài QT.", manage: "Đánh giá ECG/QTc, tránh phối hợp nếu có yếu tố nguy cơ.", src: "Nhãn hydroxychloroquine (FDA)" },
  { a: ["@antihistamine_h1"], b: ["@sedative_cns"], level: 1, mech: "Kháng H1 thế hệ 1 cộng tác dụng an thần (thế hệ 2 ít hơn).", manage: "Dặn bệnh nhân tránh lái xe, tránh rượu.", src: "Khuyến cáo chung" }
];

// Thuốc chống chỉ định / tránh dùng khi có thai (rà nhanh, không đầy đủ)
window.PREGNANCY_AVOID = {
  isotretinoin: "Chống chỉ định (gây quái thai)", acitretin: "Chống chỉ định (gây quái thai; tránh thai 3 năm sau ngưng)",
  alitretinoin: "Chống chỉ định", methotrexate: "Chống chỉ định", thalidomide: "Chống chỉ định", finasteride: "Chống chỉ định",
  dutasteride: "Chống chỉ định", spironolactone: "Tránh dùng (kháng androgen)", doxycycline: "Tránh dùng (từ tuần 15)",
  minocycline: "Tránh dùng (từ tuần 15)", tetracycline: "Tránh dùng (từ tuần 15)", warfarin: "Chống chỉ định (trừ trường hợp đặc biệt)",
  mycophenolate: "Chống chỉ định", "mycophenolic acid": "Chống chỉ định", leflunomide: "Chống chỉ định", misoprostol: "Chống chỉ định",
  valproate: "Tránh dùng", "valproic acid": "Tránh dùng", griseofulvin: "Chống chỉ định", ketoconazole: "Tránh dùng đường uống",
  itraconazole: "Tránh dùng", fluconazole: "Tránh dùng liều cao/kéo dài", simvastatin: "Chống chỉ định", atorvastatin: "Chống chỉ định",
  rosuvastatin: "Chống chỉ định", enalapril: "Chống chỉ định (quý 2–3)", lisinopril: "Chống chỉ định (quý 2–3)", losartan: "Chống chỉ định (quý 2–3)",
  ribavirin: "Chống chỉ định", tofacitinib: "Tránh dùng", "co-trimoxazole": "Thận trọng (quý 1 và cuối thai kỳ)"
};

// Tên Việt / tên thường gọi → tên INN dùng để tra
window.ALIASES = {
  paracetamol: "acetaminophen", "aspirin": "acetylsalicylic acid", salbutamol: "albuterol", adrenalin: "epinephrine", adrenaline: "epinephrine",
  ciclosporin: "cyclosporine", ciclosporine: "cyclosporine", rifampicin: "rifampin", chlorphenamine: "chlorpheniramine",
  "clorpheniramin": "chlorpheniramine", "cetirizin": "cetirizine", "loratadin": "loratadine", "desloratadin": "desloratadine",
  "fexofenadin": "fexofenadine", "levocetirizin": "levocetirizine", "hydroxyzin": "hydroxyzine", "doxycyclin": "doxycycline",
  "minocyclin": "minocycline", "tetracyclin": "tetracycline", "isotretinoine": "isotretinoin", "metronidazol": "metronidazole",
  "prednisolon": "prednisolone", "methylprednisolon": "methylprednisolone", "dexamethason": "dexamethasone",
  "co-trimoxazol": "co-trimoxazole", "cotrimoxazol": "co-trimoxazole", "bactrim": "co-trimoxazole", "biseptol": "co-trimoxazole",
  "omeprazol": "omeprazole", "esomeprazol": "esomeprazole", "fluconazol": "fluconazole", "itraconazol": "itraconazole",
  "ketoconazol": "ketoconazole", "terbinafin": "terbinafine", "acyclovir": "aciclovir", "valacyclovir": "valaciclovir",
  "amoxicilin": "amoxicillin", "amoxicillin clavulanate": "amoxicillin", "azithromycine": "azithromycin",
  "clarithromycine": "clarithromycin", "erythromycine": "erythromycin", "glucosamin": "glucosamine", "vitamin c": "ascorbic acid",
  "vitamin e": "tocopherol", "vitamin b6": "pyridoxine", "kẽm": "zinc", "sắt": "iron", "canxi": "calcium"
};

// Biệt dược thường gặp ở Việt Nam → hoạt chất
Object.assign(window.ALIASES, {
  acnotin:"isotretinoin", roaccutane:"isotretinoin", neotigason:"acitretin", soriatane:"acitretin",
  zyrtec:"cetirizine", xyzal:"levocetirizine", aerius:"desloratadine", telfast:"fexofenadine", clarityne:"loratadine", atarax:"hydroxyzine", bilaxten:"bilastine",
  sporal:"itraconazole", lamisil:"terbinafine", diflucan:"fluconazole", nizoral:"ketoconazole",
  medrol:"methylprednisolone", solupred:"prednisolone",
  augmentin:"amoxicillin + clavulanic acid", klacid:"clarithromycin", zithromax:"azithromycin",
  valtrex:"valaciclovir", zovirax:"aciclovir", neoral:"cyclosporine", sandimmun:"cyclosporine",
  plaquenil:"hydroxychloroquine", imuran:"azathioprine", celebrex:"celecoxib", mobic:"meloxicam", voltaren:"diclofenac",
  efferalgan:"acetaminophen", panadol:"acetaminophen", nexium:"esomeprazole", losec:"omeprazole"
});
