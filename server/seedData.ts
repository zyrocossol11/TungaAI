import type {
  HardFilterRules,
  RegulationDoc,
  RoleType,
  StoreSchema,
  StudentRecord,
  GradeBand,
  TrackType,
} from '../src/types';
import { generateAnonId, normalizeSkills, scrubVectorFields } from './privacy';
import { chunkRegulationText } from './vectorEngine';

export const DEFAULT_RULES: HardFilterRules = {
  min_team_size: 2,
  max_team_size: 4,
  same_grade_band: true,
  same_institution: false,
  require_complementary_roles: true,
  match_track: true,
  advisor_required: true,
  batch_size: 18,
};

interface SeedStudentInput {
  real_name: string;
  email: string;
  phone: string;
  institution_name: string;
  grade_band: GradeBand;
  track: TrackType;
  role_preferences: RoleType[];
  skills: string[];
  weekly_hours: number;
  project_idea: string;
  problem_interest: string;
  team_expectation: string;
  portfolio_summary: string;
}

const FICTIONAL_STUDENTS: SeedStudentInput[] = [
  // Lise - Teknofest (4 students forming strong complementary team)
  {
    real_name: 'Çınar Uysal',
    email: 'cinar.uysal@ornek-okul.edu.tr',
    phone: '0532 101 20 30',
    institution_name: 'Kuzeyşehir BİLSEM',
    grade_band: 'Lise',
    track: 'Teknofest',
    role_preferences: ['Yazılım', 'Araştırma'],
    skills: ['Python', 'OpenCV', 'YOLOv8', 'ROS2', 'Git'],
    weekly_hours: 10,
    project_idea: 'Orman yangınlarını erken tespit eden otonom keşif İHA ve termal görüntü sınıflandırma yazılımı.',
    problem_interest: 'Yangın başlangıcındaki duman ve ısı anomalilerinin uydu öncesi yerel sensörle tespiti.',
    team_expectation: 'Donanım ve uçuş kontrolü güçlü, haftalık düzenli sprint yapan uyumlu bir ekip.',
    portfolio_summary: 'Geçen yıl görüntü işleme ile tarım zararlısı tespiti prototipi geliştirdi.',
  },
  {
    real_name: 'Defne Karaman',
    email: 'defne.karaman@ornek-okul.edu.tr',
    phone: '0533 202 30 40',
    institution_name: 'Kuzeyşehir BİLSEM',
    grade_band: 'Lise',
    track: 'Teknofest',
    role_preferences: ['Donanım'],
    skills: ['ESP32', 'Pixhawk', 'Lehimleme', 'PCB', 'Termal Sensör'],
    weekly_hours: 9,
    project_idea: 'Hafif gövdeli otonom İHA üzerinde termal kamera ve LoRa haberleşme modülü entegrasyonu.',
    problem_interest: 'Düşük enerjili kablosuz sensör ağları ile ormanlık alanda kesintisiz veri aktarımı.',
    team_expectation: 'Yazılım tarafında OpenCV bilen ve saha testlerine katılabilecek takım arkadaşları.',
    portfolio_summary: 'Arduino ve STM32 tabanlı iki adet çizgi izleyen ve mini quadcopter yaptı.',
  },
  {
    real_name: 'Kerem Alptekin',
    email: 'kerem.alptekin@ornek-okul.edu.tr',
    phone: '0542 303 40 50',
    institution_name: 'Çamlık Fen Lisesi',
    grade_band: 'Lise',
    track: 'Teknofest',
    role_preferences: ['Tasarım', 'Donanım'],
    skills: ['SolidWorks', 'Fusion 360', '3D Baskı', 'Karbon Fiber', 'CAD'],
    weekly_hours: 8,
    project_idea: 'Rüzgara dayanıklı modüler İHA şasisi ve hızlı değiştirilebilir sensör yuvası tasarımı.',
    problem_interest: 'Afet bölgelerinde saha koşullarından etkilenmeyen hafif mekanik taşıyıcılar.',
    team_expectation: 'Teknik rapora ve ergonomi testlerine önem veren disiplinli bir proje ekibi.',
    portfolio_summary: '3B yazıcı ile modüler sensör kutuları ve küçük robot kol mekanizmaları modelledi.',
  },
  {
    real_name: 'Selin Yurtsever',
    email: 'selin.yurtsever@ornek-okul.edu.tr',
    phone: '0555 404 50 60',
    institution_name: 'Anadolu Bilim Lisesi',
    grade_band: 'Lise',
    track: 'Teknofest',
    role_preferences: ['Sunum', 'Araştırma'],
    skills: ['Teknik Rapor', 'Veri Analizi', 'Figma', 'Sunum Tasarımı', 'Literatür'],
    weekly_hours: 7,
    project_idea: 'Erken yangın uyarı sisteminin maliyet-fayda analizi, afet senaryo raporlaması ve arayüz sunumu.',
    problem_interest: 'Çevre güvenliği projelerinin saha uygulanabilirliği ve kamu kurumlarına entegrasyonu.',
    team_expectation: 'Mühendislik ekibiyle net iletişim kuran ve görev paylaşımına uyan çalışma ortamı.',
    portfolio_summary: 'Okul bilim şenliğinde çevre temalı poster ve ön tasarım raporunu yönetti.',
  },
  // Lise - Teknofest (3 more students for second track team)
  {
    real_name: 'Emirhan Göktürk',
    email: 'emirhan.gokturk@ornek-okul.edu.tr',
    phone: '0505 505 60 70',
    institution_name: 'Çamlık Fen Lisesi',
    grade_band: 'Lise',
    track: 'Teknofest',
    role_preferences: ['Yazılım'],
    skills: ['TypeScript', 'React', 'FastAPI', 'Veri Tabanı', 'Harita API'],
    weekly_hours: 8,
    project_idea: 'Deprem sonrası toplanma alanlarında anlık yoğunluk ve kaynak takibi yapan çevrimdışı öncelikli web paneli.',
    problem_interest: 'Afet anında internet kesildiğinde bile yerel ağ üzerinden koordinasyon sağlamak.',
    team_expectation: 'Tasarım ve saha araştırması tarafı güçlü kişilerle çalışan ürün odaklı ekip.',
    portfolio_summary: 'Okul kulüpleri için React tabanlı etkinlik takip uygulaması geliştirdi.',
  },
  {
    real_name: 'Zeynep Nur Aktaş',
    email: 'zeynep.aktas@ornek-okul.edu.tr',
    phone: '0534 606 70 80',
    institution_name: 'Kuzeyşehir BİLSEM',
    grade_band: 'Lise',
    track: 'Teknofest',
    role_preferences: ['Tasarım', 'Sunum'],
    skills: ['UI/UX', 'Figma', 'Erişilebilirlik', 'Kullanıcı Testi', 'Canva'],
    weekly_hours: 6,
    project_idea: 'Afet anında yaşlı ve engelli bireylerin tek dokunuşla erişebileceği sade acil durum arayüzü.',
    problem_interest: 'Yüksek stres altında hızlı okunabilen ve erişilebilir dijital arayüz standartları.',
    team_expectation: 'Kullanıcı deneyimine değer veren ve düzenli geri bildirim veren ekip arkadaşları.',
    portfolio_summary: 'İki farklı mobil uygulama için Figma wireframe ve tıklanabilir prototip hazırladı.',
  },
  {
    real_name: 'Arda Özbek',
    email: 'arda.ozbek@ornek-okul.edu.tr',
    phone: '0544 707 80 90',
    institution_name: 'Anadolu Bilim Lisesi',
    grade_band: 'Lise',
    track: 'Teknofest',
    role_preferences: ['Donanım', 'Araştırma'],
    skills: ['Raspberry Pi', 'Mesh Ağ', 'LoRaWAN', 'Güneş Paneli', 'Sensör'],
    weekly_hours: 9,
    project_idea: 'Afet bölgesinde şebeke yokken çalışan güneş enerjili yerel mesh haberleşme düğümü.',
    problem_interest: 'Enerji bağımsız acil iletişim istasyonları ve kapsama alanı optimizasyonu.',
    team_expectation: 'Yazılım ve arayüz ekibiyle haberleşme protokolünü birlikte test edebilmek.',
    portfolio_summary: 'Okul laboratuvarında güneş enerjili hava kalitesi ölçüm istasyonu kurdu.',
  },
  // Lise - TÜBİTAK (3 students)
  {
    real_name: 'İpek Demirtaş',
    email: 'ipek.demirtas@ornek-okul.edu.tr',
    phone: '0536 808 90 10',
    institution_name: 'Sahil Anadolu Lisesi',
    grade_band: 'Lise',
    track: 'TÜBİTAK',
    role_preferences: ['Araştırma', 'Sunum'],
    skills: ['Biyokimya', 'İstatistik', 'Rapor Yazımı', 'Deney Tasarımı', 'Excel'],
    weekly_hours: 8,
    project_idea: 'Atık zeytin karasuyundan çevre dostu biyopolimer film üretimi ve mekanik dayanım testi.',
    problem_interest: 'Tarımsal atıkların doğada çözünebilir ambalaj malzemesine dönüştürülmesi.',
    team_expectation: 'Veri görselleştirme ve deney düzeneği kurmada destek verecek meraklı arkadaşlar.',
    portfolio_summary: 'Bölge biyoloji yarışmasında doğal pigment ekstraksiyonu raporu hazırladı.',
  },
  {
    real_name: 'Kaan Bilgin',
    email: 'kaan.bilgin@ornek-okul.edu.tr',
    phone: '0507 909 10 20',
    institution_name: 'Sahil Anadolu Lisesi',
    grade_band: 'Lise',
    track: 'TÜBİTAK',
    role_preferences: ['Yazılım', 'Araştırma'],
    skills: ['Python', 'Pandas', 'Matplotlib', 'Makine Öğrenmesi', 'İstatistik'],
    weekly_hours: 7,
    project_idea: 'Biyopolimer ve malzeme deney verilerini analiz ederek dayanım tahmini yapan istatistiksel model.',
    problem_interest: 'Laboratuvar deney sayısını azaltan veri bilimi ve regresyon modelleri.',
    team_expectation: 'Araştırma sorusu net, bilimsel yöntemlere bağlı bir TÜBİTAK 2204-A takımı.',
    portfolio_summary: 'İklim verileri üzerinde Python ile zaman serisi analizi çalışması yaptı.',
  },
  {
    real_name: 'Ece Soylu',
    email: 'ece.soylu@ornek-okul.edu.tr',
    phone: '0545 111 22 33',
    institution_name: 'Kuzeyşehir BİLSEM',
    grade_band: 'Lise',
    track: 'TÜBİTAK',
    role_preferences: ['Tasarım', 'Sunum'],
    skills: ['Bilimsel Poster', '3D Modelleme', 'Video Kurgu', 'Infografik'],
    weekly_hours: 6,
    project_idea: 'Sürdürülebilir biyopolimer ambalajların yaşam döngüsünü anlatan görsel deney posteri ve ürün prototipi.',
    problem_interest: 'Bilimsel bulguların jüri ve halk için anlaşılır şekilde görselleştirilmesi.',
    team_expectation: 'Deney takvimine sadık ve karşılıklı öğrenmeye açık bir proje grubu.',
    portfolio_summary: 'Bilim fuarı için üç boyutlu süreç diyagramları ve jüri sunumu hazırladı.',
  },
  // Ortaokul - BİLSEM (4 students)
  {
    real_name: 'Mert Canpolat',
    email: 'mert.canpolat@ornek-okul.edu.tr',
    phone: '0531 222 33 44',
    institution_name: 'Kuzeyşehir BİLSEM',
    grade_band: 'Ortaokul',
    track: 'BİLSEM',
    role_preferences: ['Donanım', 'Yazılım'],
    skills: ['Scratch', 'mBlock', 'Arduino', 'Nem Sensörü', 'LED'],
    weekly_hours: 5,
    project_idea: 'Okul bahçesindeki çiçekleri toprak nemine göre otomatik sulayan güneş enerjili akıllı saksı.',
    problem_interest: 'Günlük hayatta su israfını önlemek ve bitkilerin sağlıklı büyümesini izlemek.',
    team_expectation: 'El becerisi güçlü ve beraber maket yapmayı seven arkadaşlarla çalışmak.',
    portfolio_summary: 'BİLSEM atölyesinde ultrasonik sensörlü engel algılayan mini araç yaptı.',
  },
  {
    real_name: 'Elif Naz Korkmaz',
    email: 'elif.korkmaz@ornek-okul.edu.tr',
    phone: '0541 333 44 55',
    institution_name: 'Yıldız Ortaokulu',
    grade_band: 'Ortaokul',
    track: 'BİLSEM',
    role_preferences: ['Tasarım'],
    skills: ['Tinkercad', 'Maket Tasarımı', '3D Baskı', 'Çizim', 'Geri Dönüşüm'],
    weekly_hours: 5,
    project_idea: 'Akıllı sulama sistemi için yağmur suyunu toplayan geri dönüştürülmüş malzemeli modüler saksı gövdesi.',
    problem_interest: 'Çevre dostu tasarımlar ve şehir balkonlarında yer tasarrufu sağlayan tarım.',
    team_expectation: 'Herkesin fikrinin dinlendiği, eğlenceli ama planlı çalışan bir ekip.',
    portfolio_summary: 'Tinkercad ile güneş evi ve su tasarrufu modeli çizdi.',
  },
  {
    real_name: 'Ömer Faruk Tekin',
    email: 'omer.tekin@ornek-okul.edu.tr',
    phone: '0552 444 55 66',
    institution_name: 'Kuzeyşehir BİLSEM',
    grade_band: 'Ortaokul',
    track: 'BİLSEM',
    role_preferences: ['Araştırma', 'Sunum'],
    skills: ['Gözlem Kaydı', 'Anket', 'Sunum', 'Bitki Bakımı', 'Tablo'],
    weekly_hours: 4,
    project_idea: 'Farklı toprak türlerinde akıllı sulama ile klasik sulama arasındaki su tasarrufu karşılaştırması.',
    problem_interest: 'Su kaynaklarının korunması ve öğrencilere yönelik çevre bilinci oluşturmak.',
    team_expectation: 'Not tutmaya, deney ölçümlerine ve sunum provasına zaman ayırabilen ekip.',
    portfolio_summary: 'Sınıf içi geri dönüşüm farkındalık çalışmasının anketini ve grafiğini hazırladı.',
  },
  {
    real_name: 'Asya Güler',
    email: 'asya.guler@ornek-okul.edu.tr',
    phone: '0539 555 66 77',
    institution_name: 'Yıldız Ortaokulu',
    grade_band: 'Ortaokul',
    track: 'BİLSEM',
    role_preferences: ['Yazılım', 'Tasarım'],
    skills: ['Python', 'Micro:bit', 'Blok Kodlama', 'Arayüz', 'Poster'],
    weekly_hours: 5,
    project_idea: 'Micro:bit sensörlerinden gelen sıcaklık ve nem değerlerini basit ekran grafiğinde gösteren okul takip aracı.',
    problem_interest: 'Çevresel ölçümleri sınıf panosunda anlaşılır şekilde sergilemek.',
    team_expectation: 'Donanım bağlantısında yardımcı olacak ve birlikte test yapacak takım arkadaşları.',
    portfolio_summary: 'Micro:bit ile adım sayar ve basit oda sıcaklığı uyarısı kodladı.',
  },
];

export function buildSeedStore(): StoreSchema {
  const now = new Date().toISOString();
  const usedAnon = new Set<string>();
  const institutionCodes: Record<string, string> = {};
  let nextInstChar = 65; // A, B, C...

  const getInstitutionCode = (name: string): string => {
    const key = name.trim();
    if (!institutionCodes[key]) {
      const letter =
        nextInstChar <= 90
          ? String.fromCharCode(nextInstChar++)
          : `${nextInstChar++ - 64}`;
      institutionCodes[key] = `Kurum_${letter}`;
    }
    return institutionCodes[key];
  };

  const students: StudentRecord[] = FICTIONAL_STUDENTS.map((item, idx) => {
    const anonId = generateAnonId(usedAnon);
    const rawFields = {
      project_idea: item.project_idea,
      problem_interest: item.problem_interest,
      team_expectation: item.team_expectation,
      portfolio_summary: item.portfolio_summary,
    };
    const { scrubbed, warnings } = scrubVectorFields(rawFields, {
      realName: item.real_name,
      institutionName: item.institution_name,
    });

    return {
      id: `stu_seed_${idx + 1}`,
      is_demo: true,
      created_at: now,
      updated_at: now,
      private_vault: {
        real_name: item.real_name,
        email: item.email,
        phone: item.phone,
        institution_name: item.institution_name,
        kvkk_consent_at: now,
      },
      filter_payload: {
        anon_id: anonId,
        role_preferences: item.role_preferences,
        skills: normalizeSkills(item.skills),
        grade_band: item.grade_band,
        track: item.track,
        institution_code: getInstitutionCode(item.institution_name),
        weekly_hours: item.weekly_hours,
      },
      vector_text_fields: scrubbed,
      raw_vector_text_fields: rawFields,
      pii_warnings: warnings,
      vector_ready: true,
    };
  });

  const reg1Text = `Teknofest ve BİLSEM Proje Takımı Oluşturma İlkeleri (Şablon Özet): Takımlar genellikle aynı eğitim kademesindeki (Ortaokul veya Lise) öğrencilerden oluşur ve bir danışman öğretmen rehberliğinde yürütülür. İdeal takım büyüklüğü yarışma kategorisine göre değişmekle birlikte başlangıç eşleştirmesinde 2 ila 4 kişilik çekirdek ekipler tercih edilir.

Tamamlayıcı Görev Dağılımı: Başarılı bir teknoloji veya araştırma ekibinde yalnızca aynı alana odaklanan öğrenciler yerine yazılım, donanım/mekanik, tasarım/arayüz, bilimsel araştırma ve raporlama/sunum rollerinin dengeli dağılımı gözetilir. Her öğrencinin haftalık ayırabileceği süre birbiriyle uyumlu olmalıdır.

Proje Özgünlüğü ve Raporlama: Ön tasarım raporu, problem tanımı, yöntem, yerli/sürdürülebilir çözüm önerisi ve test planı bölümlerini içerir. Gerçekleştirilecek saha veya laboratuvar testlerinin zaman planı takım üyelerinin rol dağılımıyla açıkça eşleştirilmelidir.`;

  const reg2Text = `TÜBİTAK 2204-A ve BİLSEM Araştırma Projeleri Değerlendirme Özeti (Şablon): Araştırma projelerinde temel odak bilimsel yöntemin doğru uygulanması, net bir araştırma sorusu kurulması ve ölçülebilir verilerle hipotezin sınanmasıdır. Takımlar arası iş bölümünde literatür taraması, deney düzeneği kurulumu, istatistiksel veri analizi ve bilimsel poster/sunum hazırlığı ayrı sorumluluklar olarak dağıtılır.

Etik ve KVKK Uyumu: Proje formlarında, anketlerde ve dış yapay zeka destekli analiz süreçlerinde öğrencilerin gerçek ad-soyad, telefon, e-posta, okul adı veya kimlik numarası gibi kişisel verileri açık biçimde paylaşılmamalıdır. Anonim aday kodları kullanılmalı ve danışman onayı alınmalıdır.`;

  const regulations: RegulationDoc[] = [
    {
      id: 'reg_template_1',
      title: 'Teknofest & BİLSEM Takım Kurulum Rehberi (Şablon)',
      track: 'Teknofest',
      source_file_name: 'teknofest-bilsem-sablon.txt',
      is_template: true,
      created_at: now,
      char_count: reg1Text.length,
      chunks: chunkRegulationText('reg_template_1', reg1Text, 300, 750),
    },
    {
      id: 'reg_template_2',
      title: 'TÜBİTAK & BİLSEM Araştırma ve KVKK Özeti (Şablon)',
      track: 'TÜBİTAK',
      source_file_name: 'tubitak-kvkk-sablon.txt',
      is_template: true,
      created_at: now,
      char_count: reg2Text.length,
      chunks: chunkRegulationText('reg_template_2', reg2Text, 300, 750),
    },
  ];

  return {
    version: 1,
    students,
    imported_files: [],
    regulations,
    rules: { ...DEFAULT_RULES },
    teams: [],
    unmatched_student_ids: [],
    jobs: [],
    institution_codes: institutionCodes,
    staff: [],
    chat_sessions: [],
    generated_docs: [],
  };
}
