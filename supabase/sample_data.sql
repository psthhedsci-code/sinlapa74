-- ข้อมูลทดลอง 3 กิจกรรม (ไว้ลองระบบก่อนใส่ข้อมูลจริง)
-- ลบทิ้งภายหลังด้วย:  delete from public.activities where code in ('DEMO1','DEMO2','DEMO3');

insert into public.activities (code, name, subject_group, level, building, room, team_size) values
  ('DEMO1', 'อัจฉริยภาพทางวิทยาศาสตร์ ป.4–6 (ทดลอง)', 'วิทยาศาสตร์และเทคโนโลยี', 'ป.4–6', 'อาคาร 2', 'ห้องวิทยาศาสตร์', 3),
  ('DEMO2', 'เล่านิทาน ป.1–3 (ทดลอง)', 'ภาษาไทย', 'ป.1–3', 'อาคาร 2', 'ห้องสมุด', 1),
  ('DEMO3', 'วาดภาพระบายสี ป.4–6 (ทดลอง)', 'ศิลปะ', 'ป.4–6', 'อาคารอเนกประสงค์', 'ห้องโถง', 1)
on conflict (code) do nothing;

insert into public.entries (activity_code, school_id) values
  ('DEMO1','S11'),('DEMO1','S09'),('DEMO1','S01'),('DEMO1','S02'),
  ('DEMO2','S09'),('DEMO2','S10'),('DEMO2','S05'),
  ('DEMO3','S01'),('DEMO3','S11'),('DEMO3','S08'),('DEMO3','S03')
on conflict do nothing;

insert into public.participants (activity_code, school_id, kind, prefix, first_name, last_name) values
  ('DEMO2','S09','นักเรียน','เด็กหญิง','ทดลอง','ระบบ'),
  ('DEMO2','S09','ครูผู้ฝึกสอน','นาย','ครูทดลอง','ระบบ');
