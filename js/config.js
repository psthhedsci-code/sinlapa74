// ===== ตั้งค่าระบบ: แก้ 2 บรรทัดแรกให้เป็นของโปรเจกต์ Supabase ของคุณ =====
// หาได้ที่ Supabase > ปุ่ม Connect (หรือ Project Settings > API Keys)
// ใช้ Project URL กับ Publishable key (หรือ anon key) เท่านั้น
// ห้ามใส่ service_role / secret key เด็ดขาด
window.APP_CONFIG = {
  SUPABASE_URL: 'https://brecpwhdjanwknqjgtyt.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_HflatBn68chbBMXqBoMmTA_E5A_CVPO',

  EVENT_TITLE: 'งานศิลปหัตถกรรมนักเรียน ครั้งที่ 74 · ระดับศูนย์เครือข่ายโรงเรียนเวียงเก่า',
  EVENT_SUB: 'แข่งขัน 2 ธันวาคม 2569 · สพป.ขอนแก่น เขต 5',

  // เกณฑ์ตัวแทนไปเขต: อันดับ 1 และคะแนนอย่างน้อยเท่านี้
  REP_MIN_SCORE: 80,

  // เลขที่เกียรติบัตร
  CERT_PREFIX: 'ศท74/',
  CERT_DIGITS: 4,

  // หน้าสาธารณะรีเฟรชข้อมูลเองทุกกี่วินาที (0 = ไม่รีเฟรช)
  AUTO_REFRESH_SECONDS: 60
};
