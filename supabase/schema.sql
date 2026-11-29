-- =====================================================================
-- ระบบประกาศผลการแข่งขันศิลปหัตถกรรมนักเรียน ครั้งที่ 74 (ระดับเครือข่าย)
-- วิธีใช้: เปิด Supabase > SQL Editor > New query > วางไฟล์นี้ทั้งหมด > กด Run
-- รันครั้งเดียวตอนตั้งระบบครั้งแรก
-- =====================================================================

-- ---------- ตาราง ----------

-- โรงเรียน (id เป็นรหัสภาษาอังกฤษ/ตัวเลข เช่น S01)
create table if not exists public.schools (
  id text primary key,
  name text not null,
  short_name text
);

-- กิจกรรม (code เป็นรหัสภาษาอังกฤษ/ตัวเลข เช่น SCI01 ห้ามมีภาษาไทยหรือช่องว่าง)
-- status: waiting = ยังไม่ส่งผล, unofficial = กรรมการส่งแล้ว (ผลไม่เป็นทางการ),
--         returned = แอดมินส่งกลับให้แก้, official = แอดมินยืนยันแล้ว (ล็อก)
create table if not exists public.activities (
  code text primary key check (code ~ '^[A-Za-z0-9_-]+$'),
  name text not null,
  subject_group text,
  level text,
  building text,
  room text,
  team_size int not null default 1,
  status text not null default 'waiting'
    check (status in ('waiting','unofficial','returned','official')),
  return_note text,
  submitted_at timestamptz,
  submitted_by uuid references auth.users on delete set null,
  confirmed_at timestamptz,
  confirmed_by uuid references auth.users on delete set null,
  edited_after_confirm boolean not null default false
);

-- โรงเรียนที่ส่งเข้าแข่งแต่ละกิจกรรม + คะแนน (score ว่าง = ไม่เข้าร่วม)
create table if not exists public.entries (
  activity_code text not null references public.activities(code) on delete cascade on update cascade,
  school_id text not null references public.schools(id) on delete cascade on update cascade,
  score numeric(5,2) check (score >= 0 and score <= 100),
  primary key (activity_code, school_id)
);

-- รายชื่อนักเรียนและครูผู้ฝึกสอน (ใช้ทำเกียรติบัตร อ่านได้เฉพาะแอดมิน)
create table if not exists public.participants (
  id bigint generated always as identity primary key,
  activity_code text not null,
  school_id text not null,
  kind text not null default 'นักเรียน' check (kind in ('นักเรียน','ครูผู้ฝึกสอน')),
  prefix text,
  first_name text,
  last_name text,
  foreign key (activity_code, school_id)
    references public.entries(activity_code, school_id) on delete cascade on update cascade
);

-- รูปใบคะแนนที่กรรมการแนบ
create table if not exists public.score_photos (
  id bigint generated always as identity primary key,
  activity_code text not null references public.activities(code) on delete cascade on update cascade,
  path text not null,
  uploaded_by uuid default auth.uid() references auth.users on delete set null,
  created_at timestamptz not null default now()
);

-- ประวัติการส่งผล ยืนยัน และแก้ไข
create table if not exists public.audit_log (
  id bigint generated always as identity primary key,
  activity_code text references public.activities(code) on delete cascade on update cascade,
  actor uuid default auth.uid(),
  actor_name text,
  action text not null,
  detail text,
  created_at timestamptz not null default now()
);

-- บัญชีผู้ใช้ (กรรมการ/แอดมิน)
create table if not exists public.profiles (
  id uuid primary key references auth.users on delete cascade,
  display_name text,
  role text not null default 'judge' check (role in ('judge','admin'))
);

-- ---------- สร้าง profile อัตโนมัติเมื่อเพิ่มผู้ใช้ ----------
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'name', new.email))
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- ฟังก์ชันตรวจสิทธิ์ ----------
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select role = 'admin' from public.profiles where id = auth.uid()), false)
$$;

create or replace function public.is_staff()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select role in ('judge','admin') from public.profiles where id = auth.uid()), false)
$$;

create or replace function public.my_name()
returns text language sql stable security definer set search_path = public as $$
  select coalesce((select display_name from public.profiles where id = auth.uid()), 'ไม่ทราบชื่อ')
$$;

-- ---------- สิทธิ์การเข้าถึง (RLS) ----------
alter table public.schools       enable row level security;
alter table public.activities    enable row level security;
alter table public.entries       enable row level security;
alter table public.participants  enable row level security;
alter table public.score_photos  enable row level security;
alter table public.audit_log     enable row level security;
alter table public.profiles      enable row level security;

-- ทุกคนดูโรงเรียน กิจกรรม และคะแนนได้ (หน้าประกาศผลสาธารณะ)
drop policy if exists "public read schools" on public.schools;
create policy "public read schools" on public.schools for select using (true);
drop policy if exists "public read activities" on public.activities;
create policy "public read activities" on public.activities for select using (true);
drop policy if exists "public read entries" on public.entries;
create policy "public read entries" on public.entries for select using (true);

-- แอดมินจัดการข้อมูลได้ทั้งหมด
drop policy if exists "admin all schools" on public.schools;
create policy "admin all schools" on public.schools for all using (public.is_admin()) with check (public.is_admin());
drop policy if exists "admin all activities" on public.activities;
create policy "admin all activities" on public.activities for all using (public.is_admin()) with check (public.is_admin());
drop policy if exists "admin all entries" on public.entries;
create policy "admin all entries" on public.entries for all using (public.is_admin()) with check (public.is_admin());
drop policy if exists "admin all participants" on public.participants;
create policy "admin all participants" on public.participants for all using (public.is_admin()) with check (public.is_admin());

-- รูปใบคะแนน: กรรมการ/แอดมินดูได้ กรรมการเพิ่มได้ถ้ายังไม่ยืนยันผล
drop policy if exists "staff read photos" on public.score_photos;
create policy "staff read photos" on public.score_photos for select using (public.is_staff());
drop policy if exists "staff add photos" on public.score_photos;
create policy "staff add photos" on public.score_photos for insert with check (
  public.is_staff() and exists (
    select 1 from public.activities a where a.code = activity_code and a.status <> 'official'
  )
);
drop policy if exists "delete photos" on public.score_photos;
create policy "delete photos" on public.score_photos for delete using (
  public.is_admin() or (
    uploaded_by = auth.uid() and exists (
      select 1 from public.activities a where a.code = activity_code and a.status <> 'official'
    )
  )
);

-- ประวัติ: กรรมการ/แอดมินดูได้ (เขียนผ่านฟังก์ชันเท่านั้น)
drop policy if exists "staff read log" on public.audit_log;
create policy "staff read log" on public.audit_log for select using (public.is_staff());

-- profile: ดูของตัวเองได้ แอดมินดูและแก้ได้ทุกคน
drop policy if exists "read own profile" on public.profiles;
create policy "read own profile" on public.profiles for select using (id = auth.uid() or public.is_admin());
drop policy if exists "admin update profiles" on public.profiles;
create policy "admin update profiles" on public.profiles for update using (public.is_admin()) with check (public.is_admin());

-- ---------- ฟังก์ชันงานหลัก ----------

-- กรรมการส่งผล: p_scores = {"S01": 85, "S02": null}  (null = ไม่เข้าร่วม)
create or replace function public.submit_scores(p_activity text, p_scores jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_status text;
  r record;
begin
  if not public.is_staff() then
    raise exception 'ต้องเข้าสู่ระบบเป็นกรรมการก่อน';
  end if;
  select status into v_status from public.activities where code = p_activity for update;
  if v_status is null then
    raise exception 'ไม่พบกิจกรรมนี้';
  end if;
  if v_status = 'official' then
    raise exception 'แอดมินยืนยันผลกิจกรรมนี้แล้ว ส่งเพิ่มหรือแก้ไขไม่ได้ ติดต่อแอดมิน';
  end if;
  if not exists (select 1 from public.score_photos where activity_code = p_activity) then
    raise exception 'ต้องแนบรูปใบคะแนนก่อนส่งผล';
  end if;
  for r in select school_id from public.entries where activity_code = p_activity loop
    if p_scores ? r.school_id then
      update public.entries
         set score = nullif(p_scores->>r.school_id, '')::numeric
       where activity_code = p_activity and school_id = r.school_id;
    end if;
  end loop;
  update public.activities
     set status = 'unofficial', submitted_at = now(), submitted_by = auth.uid(), return_note = null
   where code = p_activity;
  insert into public.audit_log (activity_code, actor_name, action, detail)
  values (p_activity, public.my_name(), 'กรรมการส่งผล', p_scores::text);
end $$;

-- แอดมินยืนยันผล (เป็นผลทางการ + ล็อก)
create or replace function public.confirm_activity(p_activity text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'เฉพาะแอดมินเท่านั้น';
  end if;
  update public.activities
     set status = 'official', confirmed_at = now(), confirmed_by = auth.uid()
   where code = p_activity and status = 'unofficial';
  if not found then
    raise exception 'ยืนยันได้เฉพาะกิจกรรมที่กรรมการส่งผลแล้ว';
  end if;
  insert into public.audit_log (activity_code, actor_name, action, detail)
  values (p_activity, public.my_name(), 'แอดมินยืนยันผล', 'เป็นผลทางการ');
end $$;

-- แอดมินส่งกลับให้กรรมการแก้
create or replace function public.return_activity(p_activity text, p_note text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'เฉพาะแอดมินเท่านั้น';
  end if;
  if coalesce(trim(p_note), '') = '' then
    raise exception 'กรุณาเขียนหมายเหตุว่าต้องแก้อะไร';
  end if;
  update public.activities
     set status = 'returned', return_note = p_note
   where code = p_activity and status = 'unofficial';
  if not found then
    raise exception 'ส่งกลับได้เฉพาะผลที่รอตรวจ';
  end if;
  insert into public.audit_log (activity_code, actor_name, action, detail)
  values (p_activity, public.my_name(), 'แอดมินส่งกลับให้แก้', p_note);
end $$;

-- แอดมินแก้คะแนน (ใช้ได้ทุกสถานะ รวมถึงหลังยืนยันแล้ว) ต้องมีเหตุผล
create or replace function public.admin_edit_scores(p_activity text, p_scores jsonb, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare
  r record;
  v_new numeric;
  v_detail text := '';
begin
  if not public.is_admin() then
    raise exception 'เฉพาะแอดมินเท่านั้น';
  end if;
  if coalesce(trim(p_reason), '') = '' then
    raise exception 'กรุณาเขียนเหตุผลที่แก้ไข';
  end if;
  for r in
    select e.school_id, e.score, s.name
      from public.entries e join public.schools s on s.id = e.school_id
     where e.activity_code = p_activity
  loop
    if p_scores ? r.school_id then
      v_new := nullif(p_scores->>r.school_id, '')::numeric;
      if v_new is distinct from r.score then
        v_detail := v_detail || r.name || ' ' || coalesce(r.score::text, 'ไม่เข้าร่วม')
                    || ' → ' || coalesce(v_new::text, 'ไม่เข้าร่วม') || '; ';
        update public.entries set score = v_new
         where activity_code = p_activity and school_id = r.school_id;
      end if;
    end if;
  end loop;
  update public.activities
     set edited_after_confirm = edited_after_confirm or status = 'official'
   where code = p_activity;
  insert into public.audit_log (activity_code, actor_name, action, detail)
  values (p_activity, public.my_name(), 'แอดมินแก้คะแนน',
          case when v_detail = '' then 'ไม่ได้เปลี่ยนคะแนน' else v_detail end || ' เหตุผล: ' || p_reason);
end $$;

-- ---------- ที่เก็บรูปใบคะแนน (Storage) ----------
insert into storage.buckets (id, name, public)
values ('score-sheets', 'score-sheets', false)
on conflict (id) do nothing;

drop policy if exists "staff upload score sheets" on storage.objects;
create policy "staff upload score sheets" on storage.objects for insert to authenticated
  with check (bucket_id = 'score-sheets' and public.is_staff());
drop policy if exists "staff read score sheets" on storage.objects;
create policy "staff read score sheets" on storage.objects for select to authenticated
  using (bucket_id = 'score-sheets' and public.is_staff());
drop policy if exists "admin delete score sheets" on storage.objects;
create policy "admin delete score sheets" on storage.objects for delete to authenticated
  using (bucket_id = 'score-sheets' and public.is_admin());

-- ---------- ข้อมูลโรงเรียนในเครือข่าย ----------
insert into public.schools (id, name, short_name) values
  ('S01', 'จตุรคามรังสรรค์', 'จตุ'),
  ('S02', 'บ้านโคกสูงวิทยา', 'โคกสูง'),
  ('S03', 'บ้านแดง', 'บ้านแดง'),
  ('S04', 'บ้านนาแพงคุรุรัฐสามัคคี', 'นาแพง'),
  ('S05', 'บ้านเมืองเก่า', 'เมืองเก่า'),
  ('S06', 'บ้านหนองขาม', 'หนองขาม'),
  ('S07', 'บ้านหนองนาคำประชานุเคราะห์', 'หนองนาคำ'),
  ('S08', 'บ้านหนองบัว', 'หนองบัว'),
  ('S09', 'บ้านหินร่องโนนสวรรค์', 'หินร่อง'),
  ('S10', 'โพธิ์ทองหนองเตาปูนวิทยา', 'โพธิ์ทอง'),
  ('S11', 'ภูเวียงวิทยายน', 'ภวย')
on conflict (id) do update set name = excluded.name, short_name = excluded.short_name;

-- ---------- สิทธิ์ให้หน้าเว็บเรียกตารางผ่าน API ----------
-- (จำเป็นเมื่อสร้างโปรเจกต์โดยไม่ติ๊ก "ให้สิทธิ์การเข้าถึง API แก่ตารางใหม่โดยอัตโนมัติ")
-- สิทธิ์จริงยังถูกคุมด้วย RLS ด้านบน
grant usage on schema public to anon, authenticated;
grant select on public.schools, public.activities, public.entries to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on function public.is_admin(), public.is_staff(), public.my_name() to anon, authenticated;
grant execute on function public.submit_scores(text, jsonb), public.confirm_activity(text),
  public.return_activity(text, text), public.admin_edit_scores(text, jsonb, text) to authenticated;
