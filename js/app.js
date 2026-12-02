/* ระบบประกาศผลการแข่งขันศิลปหัตถกรรม — หน้าเว็บทั้งหมด (ไม่มีขั้นตอน build) */
(function () {
  'use strict';

  var cfg = window.APP_CONFIG || {};
  var app = document.getElementById('app');
  (function addSchoolNav() {
    var ref = document.querySelector('.nav a[data-page="reps"]');
    if (!ref || document.querySelector('.nav a[data-page="school"]')) return;
    var a = document.createElement('a');
    a.href = '#/school'; a.setAttribute('data-page', 'school'); a.textContent = 'สรุปรายโรงเรียน';
    ref.parentNode.insertBefore(a, ref.nextSibling);
  })();
  document.getElementById('eventTitle').textContent = cfg.EVENT_TITLE || '';
  document.getElementById('eventSub').textContent = cfg.EVENT_SUB || '';

  if (!cfg.SUPABASE_URL || cfg.SUPABASE_URL.indexOf('YOUR_') === 0 || !window.supabase) {
    app.innerHTML = '<div class="card pad stack"><h1>ยังไม่ได้ตั้งค่าระบบ</h1>' +
      '<p>เปิดไฟล์ <b>js/config.js</b> แล้วใส่ Project URL และ Publishable key ของ Supabase ตามคู่มือ</p>' +
      (!window.supabase ? '<p class="notice err">โหลดไลบรารี Supabase ไม่ได้ ตรวจอินเทอร์เน็ตแล้วรีเฟรช</p>' : '') + '</div>';
    return;
  }

  var sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
  var BUCKET = 'score-sheets';
  var REP_MIN = cfg.REP_MIN_SCORE || 80;
  // ชื่อผู้ใช้ที่ไม่มี @ จะถูกเติมโดเมนนี้ให้ เช่น judge → judge@sinlapa74.com
  var LOGIN_DOMAIN = cfg.LOGIN_DOMAIN || 'sinlapa74.com';
  function toEmail(u) { u = u.trim().toLowerCase(); return u.indexOf('@') >= 0 ? u : u + '@' + LOGIN_DOMAIN; }
  function shortUser(e) { var suf = '@' + LOGIN_DOMAIN; return e && e.slice(-suf.length) === suf ? e.slice(0, -suf.length) : e; }

  var S = {
    session: null, profile: null,
    schools: [], schoolById: {}, activities: [], actByCode: {}, entriesByAct: {},
    loadedAt: 0
  };

  // ---------- เครื่องมือช่วย ----------
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function fmtTime(t) {
    if (!t) return '-';
    var d = new Date(t);
    return d.toLocaleString('th-TH', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  }
  function fmtScore(n) { return n == null ? '—' : (Math.round(n * 100) / 100).toString(); }
  function isStaff() { return !!(S.profile && (S.profile.role === 'judge' || S.profile.role === 'admin')); }
  function isAdmin() { return !!(S.profile && S.profile.role === 'admin'); }
  function schoolName(id) { return (S.schoolById[id] && S.schoolById[id].name) || id; }
  function errMsg(e) { return (e && (e.message || e.error_description)) || String(e); }

  var MEDALS = {
    'เหรียญทอง': { cls: 'm-gold', emo: '🥇 ' },
    'เหรียญเงิน': { cls: 'm-silver', emo: '🥈 ' },
    'เหรียญทองแดง': { cls: 'm-bronze', emo: '🥉 ' },
    'เข้าร่วม': { cls: 'm-join', emo: '' },
    'ไม่เข้าร่วม': { cls: 'm-absent', emo: '' }
  };
  var STATUS = {
    waiting: { text: 'ยังไม่ส่งผล', cls: 's-idle' },
    unofficial: { text: 'ไม่เป็นทางการ', cls: 's-warn' },
    returned: { text: 'ส่งกลับให้แก้', cls: 's-err' },
    official: { text: 'ผลเป็นทางการ', cls: 's-ok' }
  };
  function medalOf(score) {
    if (score == null) return 'ไม่เข้าร่วม';
    return score >= 80 ? 'เหรียญทอง' : score >= 70 ? 'เหรียญเงิน' : score >= 60 ? 'เหรียญทองแดง' : 'เข้าร่วม';
  }
  function awardOf(rank, score) {
    if (score == null || score < 60) return '—';
    return rank === 1 ? 'ชนะเลิศ' : rank === 2 ? 'รองชนะเลิศอันดับ 1' : rank === 3 ? 'รองชนะเลิศอันดับ 2' : 'ชมเชย';
  }
  function medalPill(m) { var x = MEDALS[m]; return '<span class="pill ' + x.cls + '">' + x.emo + esc(m) + '</span>'; }
  function statusPill(st) { var x = STATUS[st] || STATUS.waiting; return '<span class="pill ' + x.cls + '">' + x.text + '</span>'; }
  // ชนะบายที่แอดมินให้คะแนนแล้วจะมีสถานะ official และนับเหมือนกิจกรรมปกติ
  function announced(a) { return a.status === 'unofficial' || a.status === 'official'; }
  function scoredBye(a) { return !!(a && a.is_bye && a.status === 'official'); }
  function resultActs() { return S.activities.filter(function (a) { return !a.is_bye || a.status === 'official'; }); }
  // ชนะบาย: เป็นตัวแทนไปเขตโดยไม่แข่ง ไม่ระบุเหรียญ ไม่แสดงในหน้าแจ้งผล ไม่นับตารางเหรียญ
  function isBye(a) { return !!(a && a.is_bye); }
  function compActs() { return S.activities.filter(function (a) { return !a.is_bye; }); }
  var BYE_AWARD = 'ตัวแทนไปแข่งขันระดับเขตพื้นที่ (ชนะบาย)';

  // จัดอันดับ: คะแนนเท่ากันได้อันดับเดียวกันแล้วข้ามอันดับถัดไป, คะแนนว่าง = ไม่เข้าร่วม
  function rankList(list) {
    var rows = list.map(function (e) {
      return { school_id: e.school_id, school: schoolName(e.school_id), score: e.score == null || e.score === '' ? null : Number(e.score) };
    });
    rows.sort(function (a, b) {
      if (a.score == null && b.score == null) return a.school.localeCompare(b.school, 'th');
      if (a.score == null) return 1;
      if (b.score == null) return -1;
      return b.score - a.score || a.school.localeCompare(b.school, 'th');
    });
    rows.forEach(function (r) {
      if (r.score == null) { r.rank = null; } else {
        r.rank = 1 + rows.filter(function (x) { return x.score != null && x.score > r.score; }).length;
      }
      r.medal = medalOf(r.score);
      r.award = awardOf(r.rank, r.score);
      r.rep = r.rank === 1 && r.score >= REP_MIN;
    });
    return rows;
  }
  function ranked(code) {
    var rows = rankList(S.entriesByAct[code] || []);
    if (isBye(S.actByCode[code])) rows.forEach(function (x) { x.rep = true; }); // ชนะบายไปเขตทุกกรณี
    return rows;
  }

  async function fetchAll(table, build) {
    var out = [], from = 0, size = 1000;
    for (;;) {
      var q = sb.from(table).select('*').range(from, from + size - 1);
      if (build) q = build(q);
      var res = await q;
      if (res.error) throw res.error;
      out = out.concat(res.data);
      if (res.data.length < size) return out;
      from += size;
    }
  }

  async function loadData(force) {
    if (!force && S.loadedAt && Date.now() - S.loadedAt < 15000) return;
    var r = await Promise.all([
      fetchAll('schools', function (q) { return q.order('id'); }),
      fetchAll('activities', function (q) { return q.order('code'); }),
      fetchAll('entries', function (q) { return q.order('activity_code').order('school_id'); })
    ]);
    S.schools = r[0];
    S.schoolById = {};
    S.schools.forEach(function (s) { S.schoolById[s.id] = s; });
    S.activities = r[1];
    S.actByCode = {};
    S.activities.forEach(function (a) { S.actByCode[a.code] = a; });
    S.entriesByAct = {};
    r[2].forEach(function (e) { (S.entriesByAct[e.activity_code] = S.entriesByAct[e.activity_code] || []).push(e); });
    S.loadedAt = Date.now();
  }

  async function loadProfile() {
    var res = await sb.auth.getSession();
    S.session = res.data.session;
    S.profile = null;
    if (S.session) {
      var p = await sb.from('profiles').select('*').eq('id', S.session.user.id).maybeSingle();
      S.profile = p.data || null;
    }
    renderWho();
  }

  function renderWho() {
    var who = $('#who');
    if (S.session) {
      var roleTh = isAdmin() ? 'แอดมิน' : isStaff() ? 'กรรมการ' : 'ผู้ใช้';
      who.innerHTML = '<span>' + roleTh + ': ' + esc((S.profile && S.profile.display_name) || shortUser(S.session.user.email)) + '</span>' +
        '<button type="button" class="btn btn-sm" id="logoutBtn" style="background:transparent;color:#fff;border-color:#64748B">ออกจากระบบ</button>';
      $('#logoutBtn').onclick = async function () { await sb.auth.signOut(); await loadProfile(); location.hash = '#/'; route(true); };
    } else {
      who.innerHTML = '<a href="#/login">เข้าสู่ระบบ (กรรมการ/แอดมิน)</a>';
    }
    $all('.nav a[data-need]').forEach(function (a) {
      var need = a.getAttribute('data-need');
      a.hidden = !(need === 'admin' ? isAdmin() : isStaff());
    });
  }

  function setNav(page) {
    $all('.nav a').forEach(function (a) { a.classList.toggle('active', a.getAttribute('data-page') === page); });
  }

  function showError(e) {
    app.innerHTML = '<div class="notice err">เกิดข้อผิดพลาด: ' + esc(errMsg(e)) + '</div>' +
      '<p><button class="btn" onclick="location.reload()">ลองใหม่</button></p>';
  }

  function needLogin(roleText) {
    app.innerHTML = '<div class="card pad stack center"><h1>ต้องเข้าสู่ระบบก่อน</h1><p class="muted">หน้านี้สำหรับ' + roleText + '</p>' +
      '<p><a class="btn btn-primary" href="#/login">เข้าสู่ระบบ</a></p></div>';
  }

  // ---------- หน้า: ภาพรวม ----------
  function viewHome() {
    var acts = compActs();
    var byes = S.activities.filter(isBye);
    var off = acts.filter(function (a) { return a.status === 'official'; });
    var ann = S.activities.filter(announced);
    var allOff = S.activities.filter(function (a) { return a.status === 'official'; });
    var tally = {};
    S.schools.forEach(function (s) { tally[s.id] = { id: s.id, name: s.name, g: 0, s: 0, b: 0, p: 0, rep: 0 }; });
    var totals = { g: 0, s: 0, b: 0, p: 0, rep: 0 };
    allOff.forEach(function (a) {
      ranked(a.code).forEach(function (r) {
        var t = tally[r.school_id]; if (!t) return;
        var k = { 'เหรียญทอง': 'g', 'เหรียญเงิน': 's', 'เหรียญทองแดง': 'b', 'เข้าร่วม': 'p' }[r.medal];
        if (k) { t[k]++; totals[k]++; }
        if (r.rep) { t.rep++; totals.rep++; }
      });
    });
    var byeCount = 0;
    byes.forEach(function (a) {
      (S.entriesByAct[a.code] || []).forEach(function (e) {
        byeCount++;
        if (scoredBye(a)) return; // นับไปแล้วจากผลทางการ
        totals.rep++;
        if (tally[e.school_id]) tally[e.school_id].rep++;
      });
    });
    var list = Object.keys(tally).map(function (k) { return tally[k]; });
    list.sort(function (a, b) { return b.g - a.g || b.s - a.s || b.b - a.b || a.name.localeCompare(b.name, 'th'); });
    var rows = list.map(function (t, i) {
      var top = ['#F2B705', '#CBD5E1', '#E7B48A'][i];
      return '<tr><td><span class="rankdot"' + (top ? ' style="background:' + top + '"' : '') + '>' + (i + 1) + '</span></td>' +
        '<td><a href="#/school/' + encodeURIComponent(t.id) + '" style="color:inherit"><b>' + esc(t.name) + '</b></a></td><td class="c num" style="color:var(--gold)">' + t.g + '</td>' +
        '<td class="c" style="color:var(--silver)">' + t.s + '</td><td class="c" style="color:var(--bronze)">' + t.b + '</td>' +
        '<td class="c muted hide-m">' + t.p + '</td><td class="c hide-m">' + (t.g + t.s + t.b + t.p) + '</td>' +
        '<td class="c"><span class="pill rep">' + t.rep + '</span></td></tr>';
    }).join('');
    var latest = ann.slice().sort(function (a, b) { return String(b.submitted_at || '').localeCompare(String(a.submitted_at || '')); }).slice(0, 6);
    var latestHtml = latest.length ? latest.map(function (a) {
      var win = ranked(a.code).filter(function (r) { return r.rank === 1 && r.score >= 60; }).map(function (r) { return r.school; }).join(', ');
      return '<a class="actitem" href="#/results/' + encodeURIComponent(a.code) + '"><span class="s">' + fmtTime(a.submitted_at) + ' · ' + statusPill(a.status) + '</span>' +
        '<span class="t">' + esc(a.name) + '</span>' + (win ? '<span class="small" style="color:var(--gold)">🥇 ชนะเลิศ: ' + esc(win) + '</span>' : '') + '</a>';
    }).join('') : '<p class="muted">ยังไม่มีการประกาศผล</p>';
    var pct = acts.length ? Math.round(off.length / acts.length * 100) : 0;

    app.innerHTML =
      '<div class="stack home">' +
      '<div class="row between home-head"><div><h1>ภาพรวมผลการแข่งขัน</h1><p class="muted" style="margin:4px 0 0">อัปเดต ' + fmtTime(S.loadedAt) + ' · ตารางเหรียญนับเฉพาะผลทางการ</p></div>' +
      '<div class="row noprint"><button class="btn" id="refreshBtn">รีเฟรช</button><button class="btn" onclick="window.print()">พิมพ์สรุป</button></div></div>' +
      '<div class="card summary home-sum">' +
      '<div class="sum-item"><div class="muted">กิจกรรมที่จัดแข่ง</div><div class="stat-num">' + acts.length + '</div><div class="small muted">' + S.schools.length + ' โรงเรียน</div></div>' +
      '<div class="sum-item"><div class="muted">ผลทางการแล้ว</div><div class="stat-num">' + off.length + ' <span class="small muted">/ ' + acts.length + '</span></div><div class="bar"><span style="width:' + pct + '%"></span></div>' +
      '<div class="small muted" style="margin-top:6px">ไม่เป็นทางการ ' + acts.filter(function (a) { return a.status === 'unofficial'; }).length + ' กิจกรรม</div></div>' +
      '<div class="sum-item"><div class="muted">เหรียญที่มอบแล้ว</div><div class="row" style="margin-top:8px;font-weight:700;font-size:20px"><span style="color:var(--gold)">🥇 ' + totals.g + '</span><span style="color:var(--silver)">🥈 ' + totals.s + '</span><span style="color:var(--bronze)">🥉 ' + totals.b + '</span></div><div class="small muted">เข้าร่วม ' + totals.p + '</div></div>' +
      '<div class="sum-item"><div class="muted">ตัวแทนไประดับเขต</div><div class="stat-num" style="color:var(--blue)">' + totals.rep + '</div><div class="small muted">' + (byeCount ? 'รวมชนะบาย ' + byeCount + ' รายการ · ' : '') + '<a href="#/reps">ดูรายการตัวแทน →</a></div></div>' +
      '</div>' +
      '<div class="layout"><section class="card col-main"><div class="card-head"><h2>ตารางเหรียญรายโรงเรียน</h2><span class="small muted">เรียงตาม ทอง → เงิน → ทองแดง</span></div>' +
      '<div class="scroll"><table class="tbl medaltbl"><thead><tr><th>อันดับ</th><th>โรงเรียน</th><th class="c">🥇<span class="lbl"> ทอง</span></th><th class="c">🥈<span class="lbl"> เงิน</span></th><th class="c">🥉<span class="lbl"> ทองแดง</span></th><th class="c hide-m">เข้าร่วม</th><th class="c hide-m">รวม</th><th class="c">ไปเขต</th></tr></thead><tbody>' + rows + '</tbody></table></div></section>' +
      '<aside class="col-side stack"><section class="card pad"><h2 style="margin-bottom:10px">ประกาศผลล่าสุด</h2><div class="actlist">' + latestHtml + '</div></section>' +
      '<section class="card pad notice warn"><h3 style="font-size:17px;margin-bottom:6px">เกณฑ์การตัดสิน</h3><div class="small">🥇 เหรียญทอง 80–100 · 🥈 เหรียญเงิน 70–79 · 🥉 เหรียญทองแดง 60–69 · เข้าร่วม ต่ำกว่า 60<br>ชมเชย: อันดับ 4 ลงไปที่ได้ 60 คะแนนขึ้นไป · คะแนนเท่ากันได้อันดับเดียวกันแล้วข้ามอันดับถัดไป<br>รายการชนะบายนับเป็นตัวแทนไปเขต แต่ไม่นับในตารางเหรียญ</div></section></aside></div>' +
      '</div>';
    $('#refreshBtn').onclick = function () { route(true); };
  }

  // ---------- หน้า: ผลรายกิจกรรม ----------
  // ---------- หน้า: ผลรายกิจกรรม (กลุ่มสาระ → กิจกรรม → อันดับ) ----------
  function liveBadge(a) {
    if (a.status === 'official') return '<span class="badge-live">ประกาศผลแล้ว</span>';
    if (a.status === 'unofficial') return '<span class="pill s-warn" style="font-size:12px;padding:0 8px">ผลไม่เป็นทางการ</span>';
    return '';
  }
  function groupsOf(acts) {
    var order = [], map = {};
    acts.forEach(function (a) {
      var g = a.subject_group || 'อื่น ๆ';
      if (!map[g]) { map[g] = []; order.push(g); }
      map[g].push(a);
    });
    return order.map(function (g) { return { name: g, acts: map[g] }; });
  }
  function actLinks(list, startNo) {
    return '<ol class="actgrid" start="' + (startNo || 1) + '">' + list.map(function (a) {
      return '<li><a href="#/results/' + encodeURIComponent(a.code) + '">' + liveBadge(a) + ' <span>' + esc(a.name) + '</span></a></li>';
    }).join('') + '</ol>';
  }
  var resQ = '';
  function viewResults(code, sub) {
    var acts = resultActs();
    var groups = groupsOf(acts);
    if (code === 'g') return viewGroup(sub, groups);
    if (code) return viewDetail(code);
    app.innerHTML = '<div class="stack"><div class="row between"><div><h1>ผลการแข่งขันรายกิจกรรม</h1><p class="muted" style="margin:4px 0 0">เลือกกลุ่มสาระ แล้วเลือกกิจกรรมเพื่อดูอันดับของทุกโรงเรียน</p></div>' +
      '<label class="f noprint" style="min-width:260px">ค้นหากิจกรรม<input type="search" id="rq" placeholder="พิมพ์ชื่อกิจกรรม" value="' + esc(resQ) + '"></label></div>' +
      '<div id="rbody"></div></div>';
    function draw() {
      var q = resQ.trim().toLowerCase();
      if (q) {
        var hit = acts.filter(function (a) { return a.name.toLowerCase().indexOf(q) >= 0; });
        $('#rbody').innerHTML = '<section class="card pad">' + (hit.length ? actLinks(hit) : '<p class="muted">ไม่พบกิจกรรม</p>') + '</section>';
        return;
      }
      $('#rbody').innerHTML = '<div class="groupgrid">' + groups.map(function (g, i) {
        var done = g.acts.filter(function (a) { return a.status === 'official'; }).length;
        var pend = g.acts.filter(function (a) { return a.status === 'unofficial'; }).length;
        var pct = Math.round(done / g.acts.length * 100);
        return '<a class="card groupcard" href="#/results/g/' + encodeURIComponent(g.name) + '">' +
          '<span class="gno">' + String(i + 1).padStart(2, '0') + '</span>' +
          '<span class="gname">' + esc(g.name) + '</span>' +
          '<span class="small muted">' + g.acts.length + ' กิจกรรม · ประกาศผลแล้ว ' + done + (pend ? ' · ไม่เป็นทางการ ' + pend : '') + '</span>' +
          '<span class="bar"><span style="width:' + pct + '%"></span></span>' +
          (done ? '<span class="badge-live" style="position:absolute;top:14px;right:14px">ประกาศผลแล้ว</span>' : '') + '</a>';
      }).join('') + '</div>';
    }
    $('#rq').oninput = function (e) { resQ = e.target.value; draw(); };
    draw();
  }
  function viewGroup(name, groups) {
    var g = groups.filter(function (x) { return x.name === name; })[0];
    if (!g) { app.innerHTML = '<div class="notice err">ไม่พบกลุ่มสาระนี้</div><p><a href="#/results">← กลับไปเลือกกลุ่มสาระ</a></p>'; return; }
    var no = groups.indexOf(g) + 1;
    var done = g.acts.filter(function (a) { return a.status === 'official'; }).length;
    app.innerHTML = '<div class="stack"><div><a href="#/results">← กลุ่มสาระทั้งหมด</a>' +
      '<h1 style="margin-top:6px">' + String(no).padStart(2, '0') + ' ' + esc(g.name) + '</h1>' +
      '<p class="muted" style="margin:4px 0 0">' + g.acts.length + ' กิจกรรม · ประกาศผลแล้ว ' + done + ' กิจกรรม · กดชื่อกิจกรรมเพื่อดูผล</p></div>' +
      '<section class="card pad">' + actLinks(g.acts) + '</section></div>';
  }
  function viewDetail(code) {
    var a = S.actByCode[code];
    if (!a) { app.innerHTML = '<div class="notice err">ไม่พบกิจกรรม</div><p><a href="#/results">← กลับ</a></p>'; return; }
    var back = '<a href="#/results">ผลรายกิจกรรม</a> › <a href="#/results/g/' + encodeURIComponent(a.subject_group || 'อื่น ๆ') + '">' + esc(a.subject_group || 'อื่น ๆ') + '</a>';
    app.innerHTML = '<div class="stack"><div class="small noprint">' + back + '</div><section class="card" id="detail"></section></div>';
    var d = $('#detail');
    if (isBye(a) && !scoredBye(a)) { d.innerHTML = '<div class="big-empty"><h2>' + esc(a.name) + '</h2><p class="muted">กิจกรรมนี้ชนะบาย ไม่มีการแข่งขัน · ดูได้ที่ <a href="#/reps">สรุปตัวแทนไปเขต</a></p></div>'; return; }
    var head = '<div class="card-head"><div><div class="small muted">' + esc(a.subject_group || '') + ' · ' + esc(a.level || '') + '</div>' +
      '<h2 style="font-size:23px">' + esc(a.name) + ' ' + liveBadge(a) + '</h2><div class="row small muted"><span>อาคาร: <b style="color:var(--ink)">' + esc(a.building || '-') + '</b></span>' +
      '<span>ห้อง: <b style="color:var(--ink)">' + esc(a.room || '-') + '</b></span><span>ส่งเข้าแข่ง: <b style="color:var(--ink)">' + (S.entriesByAct[a.code] || []).length + ' โรงเรียน</b></span></div></div>' +
      '<button class="btn noprint" onclick="window.print()">พิมพ์ผลกิจกรรมนี้</button></div>';
    if (!announced(a)) {
      d.innerHTML = head + '<div class="big-empty"><h2>ยังไม่ประกาศผล</h2><p class="muted">กำลังแข่งขัน หรือรอกรรมการส่งผล</p></div>';
      return;
    }
    var off = a.status === 'official';
    var banner = '<div class="notice ' + (off ? 'ok' : 'warn') + '" style="margin:16px 20px 0">' + statusPill(a.status) + ' ' +
      (off ? (a.is_bye ? 'รายการชนะบาย · แอดมินให้คะแนนแล้ว · เป็นตัวแทนไปเขต' : 'แอดมินตรวจกับใบคะแนนตัวจริงและยืนยันแล้ว') + (a.edited_after_confirm ? ' · มีการแก้ไขโดยแอดมินหลังยืนยัน' : '') : 'กรรมการส่งผลแล้ว รอแอดมินตรวจกับใบคะแนนตัวจริง อันดับอาจเปลี่ยนได้') + '</div>';
    var team = a.team_size > 1 ? a.team_size + ' คน (ทีม)' : '1 คน';
    var rows = ranked(a.code).map(function (r) {
      return '<tr' + (r.rep ? ' class="hl"' : '') + '><td class="num" style="font-size:18px">' + (r.rank || '—') + '</td><td><b>' + esc(r.school) + '</b></td>' +
        '<td class="muted">' + (r.score == null ? 'ไม่ส่งนักเรียน' : team) + '</td><td class="r num">' + fmtScore(r.score) + '</td>' +
        '<td>' + medalPill(r.medal) + '</td><td style="white-space:nowrap;font-weight:' + (r.rank && r.rank <= 3 && r.award !== '—' ? 700 : 500) + '">' + esc(r.award) + '</td>' +
        '<td>' + (r.rep ? '<span class="pill rep">ตัวแทนไปเขต</span>' : '') + '</td></tr>';
    }).join('');
    d.innerHTML = head + banner + '<div class="scroll"><table class="tbl" style="min-width:760px;margin-top:12px"><thead><tr><th>อันดับ</th><th>โรงเรียน</th><th>ผู้เข้าแข่งขัน</th><th class="r">คะแนน</th><th>ผลรางวัล</th><th>ตำแหน่งรางวัล</th><th>หมายเหตุ</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
      '<div class="card-foot small muted">กรรมการส่งผล ' + fmtTime(a.submitted_at) + (off ? ' · แอดมินยืนยัน ' + fmtTime(a.confirmed_at) : '') + '</div>';
  }

  function uniq(arr) {
    var seen = {}, out = [];
    arr.forEach(function (x) { if (x && !seen[x]) { seen[x] = 1; out.push(x); } });
    return out;
  }

  // ---------- หน้า: สรุปรายโรงเรียน ----------
  // แถวผลของโรงเรียนหนึ่งในทุกกิจกรรมที่ส่ง (รวมชนะบาย)
  function schoolRows(sid) {
    var out = [];
    S.activities.forEach(function (a) {
      if (!(S.entriesByAct[a.code] || []).some(function (e) { return e.school_id === sid; })) return;
      var row = { a: a, score: null, medal: '', rank: null, award: '', rep: false, state: 'wait' };
      if (isBye(a) && !scoredBye(a)) { row.state = 'bye'; row.rep = true; row.award = 'ชนะบาย'; }
      else if (announced(a)) {
        var r = ranked(a.code).filter(function (x) { return x.school_id === sid; })[0];
        if (r) { row.score = r.score; row.medal = r.medal; row.rank = r.rank; row.award = r.award === '—' ? '' : r.award; row.rep = r.rep; }
        row.state = a.status === 'official' ? 'off' : 'unoff';
      }
      out.push(row);
    });
    return out;
  }
  function schoolStats(rows) {
    var t = { n: rows.length, g: 0, s: 0, b: 0, p: 0, ab: 0, win: 0, rep: 0, bye: 0, wait: 0, unoff: 0 };
    rows.forEach(function (r) {
      if (r.state === 'bye') { t.bye++; t.rep++; return; }
      if (r.state === 'wait') { t.wait++; return; }
      if (r.rep) t.rep++;
      if (r.state !== 'off') { t.unoff++; return; } // เหรียญนับเฉพาะผลทางการ (ตรงกับตารางเหรียญ)
      if (r.award === 'ชนะเลิศ') t.win++;
      var k = { 'เหรียญทอง': 'g', 'เหรียญเงิน': 's', 'เหรียญทองแดง': 'b', 'เข้าร่วม': 'p', 'ไม่เข้าร่วม': 'ab' }[r.medal];
      if (k) t[k]++;
    });
    return t;
  }
  function viewSchool(sid) {
    var schools = S.schools.slice().sort(function (x, y) { return x.name.localeCompare(y.name, 'th'); });
    var sel = '<label class="f noprint" style="min-width:280px">เลือกโรงเรียน<select id="schSel"><option value="">— ทุกโรงเรียน —</option>' +
      schools.map(function (x) { return '<option value="' + esc(x.id) + '"' + (x.id === sid ? ' selected' : '') + '>' + esc(x.name) + '</option>'; }).join('') + '</select></label>';
    var school = S.schools.filter(function (x) { return x.id === sid; })[0];
    if (!school) {
      var cards = schools.map(function (x) {
        var t = schoolStats(schoolRows(x.id));
        return '<a class="card pad schcard" href="#/school/' + encodeURIComponent(x.id) + '"><b style="font-size:18px">' + esc(x.name) + '</b>' +
          '<span class="small muted">ส่งแข่ง ' + t.n + ' รายการ' + (t.bye ? ' (ชนะบาย ' + t.bye + ')' : '') + '</span>' +
          '<span class="row" style="gap:12px;font-weight:700"><span style="color:var(--gold)">🥇 ' + t.g + '</span><span style="color:var(--silver)">🥈 ' + t.s + '</span><span style="color:var(--bronze)">🥉 ' + t.b + '</span>' +
          '<span class="pill rep" style="margin-left:auto">ไปเขต ' + t.rep + '</span></span></a>';
      }).join('');
      app.innerHTML = '<div class="stack"><div class="row between"><div><h1>สรุปผลรายโรงเรียน</h1><p class="muted" style="margin:4px 0 0">เลือกโรงเรียนเพื่อดูผลทุกกิจกรรมที่ส่งแข่ง</p></div>' + sel + '</div>' +
        '<div class="schgrid">' + cards + '</div></div>';
      $('#schSel').onchange = function (e) { location.hash = '#/school/' + encodeURIComponent(e.target.value); };
      return;
    }
    var rows = schoolRows(sid);
    var t = schoolStats(rows);
    var groups = uniq(rows.map(function (r) { return r.a.subject_group || 'ไม่ระบุกลุ่มสาระ'; }));
    function resCells(r) {
      if (r.state === 'wait') return '<td class="r muted">—</td><td><span class="pill s-idle">รอผล</span></td><td class="c muted">—</td><td></td>';
      if (r.state === 'bye') return '<td class="r muted">—</td><td class="muted">ไม่ระบุเหรียญ</td><td class="c muted">—</td><td>ชนะบาย</td>';
      return '<td class="r num">' + fmtScore(r.score) + '</td><td>' + medalPill(r.medal) + (r.state === 'unoff' ? ' <span class="pill s-warn">ไม่เป็นทางการ</span>' : '') + '</td>' +
        '<td class="c num">' + (r.rank || '—') + '</td><td style="white-space:nowrap;font-weight:600">' + esc(r.award) + '</td>';
    }
    var body = groups.map(function (g) {
      var list = rows.filter(function (r) { return (r.a.subject_group || 'ไม่ระบุกลุ่มสาระ') === g; });
      return '<tr class="group"><td colspan="6">' + esc(g) + ' <span class="small muted" style="font-family:Sarabun">(' + list.length + ' รายการ)</span></td></tr>' +
        list.map(function (r) {
          var nameHtml = r.state === 'bye' ? '<b>' + esc(r.a.name) + '</b>' : '<a href="#/results/' + encodeURIComponent(r.a.code) + '"><b>' + esc(r.a.name) + '</b></a>';
          return '<tr><td>' + nameHtml + '</td>' + resCells(r) + '<td>' + (r.rep ? '<span class="pill rep">ไปเขต</span>' : '') + '</td></tr>';
        }).join('');
    }).join('');
    function stat(label, val, color) { return '<div class="sum-item"><div class="muted">' + label + '</div><div class="stat-num"' + (color ? ' style="color:' + color + '"' : '') + '>' + val + '</div></div>'; }
    app.innerHTML = '<div class="stack"><div class="noprint"><a href="#/school">← ทุกโรงเรียน</a></div>' +
      '<div class="row between"><div><h1>สรุปผล: ' + esc(school.name) + '</h1><p class="muted" style="margin:4px 0 0">ส่งแข่ง ' + t.n + ' รายการ' + (t.bye ? ' · ชนะบาย ' + t.bye + ' รายการ' : '') + (t.wait ? ' · รอผล ' + t.wait + ' รายการ' : '') + (t.unoff ? ' · ไม่เป็นทางการ ' + t.unoff + ' รายการ (ยังไม่นับเหรียญ)' : '') + '</p></div>' +
      '<div class="row noprint" style="align-items:flex-end">' + sel + '<button class="btn" onclick="window.print()">พิมพ์</button><button class="btn btn-primary" id="schXlsx">ดาวน์โหลด (.xlsx)</button></div></div>' +
      '<div class="card summary sum5">' + stat('🥇 เหรียญทอง', t.g, 'var(--gold)') + stat('🥈 เหรียญเงิน', t.s, 'var(--silver)') + stat('🥉 เหรียญทองแดง', t.b, 'var(--bronze)') +
      stat('ชนะเลิศ', t.win) + stat('ตัวแทนไปเขต', t.rep, 'var(--blue)') + '</div>' +
      ((t.p || t.ab) ? '<p class="small muted" style="margin:0">เข้าร่วม ' + t.p + ' · ไม่เข้าร่วม ' + t.ab + '</p>' : '') +
      '<section class="card"><div class="scroll"><table class="tbl" style="min-width:760px"><thead><tr><th>กิจกรรม</th><th class="r">คะแนน</th><th>ผลรางวัล</th><th class="c">อันดับ</th><th>ตำแหน่งรางวัล</th><th>ไปเขต</th></tr></thead><tbody>' +
      (body || '<tr><td colspan="6" class="muted">ไม่มีกิจกรรมที่ส่งแข่ง</td></tr>') + '</tbody></table></div></section></div>';
    $('#schSel').onchange = function (e) { location.hash = '#/school/' + encodeURIComponent(e.target.value); };
    $('#schXlsx').onclick = function () {
      download(rows.map(function (r) {
        return { 'กลุ่มสาระ': r.a.subject_group, 'กิจกรรม': r.a.name, 'ระดับชั้น': r.a.level,
          'คะแนน': r.score == null ? '' : r.score,
          'ผลรางวัล': r.state === 'bye' ? 'ไม่ระบุเหรียญ' : r.state === 'wait' ? 'รอผล' : r.medal,
          'อันดับ': r.rank || '', 'ตำแหน่งรางวัล': r.award, 'ตัวแทนไปเขต': r.rep ? 'ใช่' : '',
          'สถานะผล': r.state === 'bye' ? 'ชนะบาย' : STATUS[r.a.status].text };
      }), 'สรุปผล_' + school.name);
    };
  }

  // ---------- หน้า: ตัวแทนไปเขต ----------
  async function viewReps() {
    // ชื่อเฉพาะตัวแทน (ฐานข้อมูลส่งมาเฉพาะคนที่ได้ไปเขต)
    var names = {};
    var nr = await sb.rpc('rep_names');
    if (!nr.error && nr.data) nr.data.forEach(function (p) { var k = p.activity_code + '|' + p.school_id; (names[k] = names[k] || []).push(p); });
    var namesReady = !nr.error;
    function nameCell(it, kind) {
      if (it.a.status === 'unofficial') return '<span class="small muted">รอยืนยันผล</span>';
      var ps = (names[it.a.code + '|' + it.r.school_id] || []).filter(function (p) { return p.kind === kind; });
      return ps.length ? '<div>' + ps.map(function (p) { return '<span class="nm">' + esc(personName(p)) + '</span>'; }).join('') + '</div>' : '' || '<span class="muted">-</span>';
    }
    var items = [];
    S.activities.filter(announced).forEach(function (a) {
      ranked(a.code).forEach(function (r) { if (r.rep) items.push({ a: a, r: r, bye: isBye(a) }); });
    });
    S.activities.filter(function (a) { return isBye(a) && !scoredBye(a); }).forEach(function (a) {
      (S.entriesByAct[a.code] || []).forEach(function (e) {
        items.push({ a: a, bye: true, r: { school_id: e.school_id, school: schoolName(e.school_id), score: null, medal: '', rep: true } });
      });
    });
    var byeN = items.filter(function (it) { return it.bye; }).length;
    var bySchool = {};
    items.forEach(function (it) { bySchool[it.r.school] = (bySchool[it.r.school] || 0) + 1; });
    var chips = Object.keys(bySchool).sort(function (x, y) { return bySchool[y] - bySchool[x]; })
      .map(function (k) { return '<span class="chip">' + esc(k) + ' <b>' + bySchool[k] + '</b></span>'; }).join('') || '<span class="muted">ยังไม่มีตัวแทน</span>';
    var groups = uniq(items.map(function (it) { return it.a.subject_group || 'ไม่ระบุกลุ่มสาระ'; }));
    var body = groups.map(function (g) {
      var list = items.filter(function (it) { return (it.a.subject_group || 'ไม่ระบุกลุ่มสาระ') === g; });
      return '<tr class="group"><td colspan="6">' + esc(g) + ' <span class="small muted" style="font-family:Sarabun">(' + list.length + ' รายการ)</span></td></tr>' +
        list.map(function (it) {
          return '<tr><td class="act"><a href="#/results/' + encodeURIComponent(it.a.code) + '"><b>' + esc(it.a.name) + '</b></a></td><td data-l="โรงเรียน">' + esc(it.r.school) + '</td>' +
            (namesReady ? '<td class="names" data-l="นักเรียน">' + nameCell(it, 'นักเรียน') + '</td><td class="names" data-l="ครูผู้ฝึกซ้อม">' + nameCell(it, 'ครูผู้ฝึกสอน') + '</td>' : '') +
            (it.r.score == null ? '<td class="r muted nowrap" data-l="ผล">ไม่ระบุเหรียญ</td>' : '<td class="r num nowrap" data-l="ผล">' + ((MEDALS[it.r.medal] || {}).emo || '') + fmtScore(it.r.score) + '</td>') +
            '<td class="nowrap" data-l="สถานะ">' + (it.bye ? '<span class="pill rep">ชนะบาย</span>' : statusPill(it.a.status)) + '</td></tr>';
        }).join('');
    }).join('');
    app.innerHTML = '<div class="stack"><div class="row between"><div><h1>สรุปตัวแทนไปแข่งขันระดับเขตพื้นที่</h1><p class="muted" style="margin:4px 0 0">ตัวแทน ' + items.length + ' รายการ' + (byeN ? ' (รวมชนะบาย ' + byeN + ' รายการ)' : '') + '</p></div>' +
      '<div class="row noprint"><button class="btn" onclick="window.print()">พิมพ์</button>' + (isAdmin() ? '<a class="btn" href="#/repnames">รายชื่อนักเรียน/ครูผู้ฝึกซ้อม</a><button class="btn btn-primary" id="repXlsx">ดาวน์โหลด (.xlsx)</button>' : '') + '</div></div>' +
      '<section class="card pad"><h2 style="margin-bottom:10px">จำนวนตัวแทนรายโรงเรียน</h2><div class="chips">' + chips + '</div></section>' +
      '<section class="card"><div class="scroll"><table class="tbl reptable"><thead><tr><th>กิจกรรม</th><th>โรงเรียนตัวแทน</th>' + (namesReady ? '<th>นักเรียน</th><th>ครูผู้ฝึกซ้อม</th>' : '') + '<th class="r">คะแนน</th><th>สถานะผล</th></tr></thead><tbody>' +
      (body || '<tr><td colspan="6" class="muted">ยังไม่มีตัวแทน</td></tr>') + '</tbody></table></div></section>' +
      '<div class="notice info"><b>หลักเกณฑ์:</b> ได้อันดับ 1 ของกิจกรรม และได้ ' + REP_MIN + ' คะแนนขึ้นไป (ถ้าอันดับ 1 คะแนนเท่ากัน จะได้เป็นตัวแทนทุกโรงเรียนที่เท่ากัน) · รายการที่ยัง "ไม่เป็นทางการ" อาจเปลี่ยนได้ · รายการ "ชนะบาย" ได้เป็นตัวแทนโดยไม่แข่ง ไม่ระบุเหรียญ และไม่นับในตารางเหรียญ</div>' + '</div>';
    var btn = $('#repXlsx');
    if (btn) btn.onclick = function () {
      download(items.map(function (it) {
        return { 'กลุ่มสาระ': it.a.subject_group, 'กิจกรรม': it.a.name, 'ระดับชั้น': it.a.level, 'โรงเรียน': it.r.school,
          'คะแนน': it.r.score == null ? '' : it.r.score, 'ผลรางวัล': it.r.score == null ? 'ไม่ระบุเหรียญ' : it.r.medal, 'สถานะผล': it.bye ? 'ชนะบาย' : STATUS[it.a.status].text };
      }), 'ตัวแทนไปเขต');
    };
  }

  // ---------- หน้า: รายชื่อนักเรียนและครูผู้ฝึกซ้อม ตัวแทนไปเขต (แอดมิน) ----------
  var rnOpt = { school: '', unoff: false };
  function repItemsFor(unoff) {
    var items = [];
    S.activities.forEach(function (a) {
      var ok = a.status === 'official' || (unoff && a.status === 'unofficial');
      if (ok) ranked(a.code).forEach(function (r) { if (r.rep) items.push({ a: a, r: r, bye: isBye(a) }); });
      else if (isBye(a)) (S.entriesByAct[a.code] || []).forEach(function (e) {
        items.push({ a: a, bye: true, r: { school_id: e.school_id, school: schoolName(e.school_id), score: null, medal: '', award: '' } });
      });
    });
    return items;
  }
  function personName(p) { return (p.prefix || '') + (p.first_name || '') + ' ' + (p.last_name || ''); }
  async function viewRepNames() {
    if (!isAdmin()) return needLogin('แอดมิน');
    app.innerHTML = '<p class="muted">กำลังโหลดรายชื่อ…</p>';
    var parts = await fetchAll('participants', function (q) { return q.order('id'); });
    var byKey = {};
    parts.forEach(function (p) { var k = p.activity_code + '|' + p.school_id; (byKey[k] = byKey[k] || []).push(p); });
    app.innerHTML = '<div class="stack"><div class="noprint"><a href="#/reps">← สรุปตัวแทนไปเขต</a></div>' +
      '<section class="card pad row noprint" style="align-items:flex-end">' +
      '<label class="f" style="flex:1 1 280px">โรงเรียน<select id="rnSchool"><option value="">ทุกโรงเรียน</option>' + S.schools.map(function (x) { return '<option value="' + esc(x.id) + '"' + (x.id === rnOpt.school ? ' selected' : '') + '>' + esc(x.name) + '</option>'; }).join('') + '</select></label>' +
      '<label style="flex:1 1 260px"><input type="checkbox" id="rnUnoff"' + (rnOpt.unoff ? ' checked' : '') + '> รวมผลที่ยังไม่เป็นทางการ</label>' +
      '<button class="btn" onclick="window.print()">พิมพ์</button><button class="btn btn-primary" id="rnXlsx">ดาวน์โหลด (.xlsx)</button></section>' +
      '<div id="rnBody"></div></div>';
    function build() {
      return repItemsFor(rnOpt.unoff).filter(function (it) { return !rnOpt.school || it.r.school_id === rnOpt.school; }).map(function (it) {
        var ps = byKey[it.a.code + '|' + it.r.school_id] || [];
        it.students = ps.filter(function (p) { return p.kind === 'นักเรียน'; });
        it.coaches = ps.filter(function (p) { return p.kind === 'ครูผู้ฝึกสอน'; });
        return it;
      });
    }
    function resultText(it) {
      if (it.r.score == null) return 'ชนะบาย';
      return it.r.medal + (it.r.award && it.r.award !== '—' ? ' ' + it.r.award : '') + ' (' + fmtScore(it.r.score) + ')' + (it.a.status === 'unofficial' ? ' *ไม่เป็นทางการ' : '');
    }
    function draw() {
      var items = build();
      var schoolLabel = rnOpt.school ? 'โรงเรียน' + schoolName(rnOpt.school) : 'ทุกโรงเรียน';
      var nStu = 0, nCoach = 0;
      var groups = uniq(items.map(function (it) { return it.a.subject_group || 'ไม่ระบุกลุ่มสาระ'; }));
      var no = 0;
      var body = groups.map(function (g) {
        var list = items.filter(function (it) { return (it.a.subject_group || 'ไม่ระบุกลุ่มสาระ') === g; });
        return '<tr class="group"><td colspan="6">' + esc(g) + '</td></tr>' + list.map(function (it) {
          no++; nStu += it.students.length; nCoach += it.coaches.length;
          return '<tr><td class="c">' + no + '</td><td><b>' + esc(it.a.name) + '</b></td><td>' + esc(it.r.school) + '</td><td class="small">' + esc(resultText(it)) + '</td>' +
            '<td class="names">' + (it.students.map(function (p, i) { return (i + 1) + '. ' + esc(personName(p)); }).join('<br>') || '<span class="muted">-</span>') + '</td>' +
            '<td class="names">' + (it.coaches.map(function (p, i) { return (i + 1) + '. ' + esc(personName(p)); }).join('<br>') || '<span class="muted">-</span>') + '</td></tr>';
        }).join('');
      }).join('');
      $('#rnBody').innerHTML = '<section class="card"><div class="pad center printhead"><h2>รายชื่อนักเรียนและครูผู้ฝึกซ้อม ตัวแทนไปแข่งขันระดับเขตพื้นที่</h2>' +
        '<div>' + esc(cfg.EVENT_TITLE || '') + '</div><div class="small muted">' + esc(schoolLabel) + ' · ' + items.length + ' รายการ · นักเรียน ' + nStu + ' คน · ครูผู้ฝึกซ้อม ' + nCoach + ' คน</div></div>' +
        '<div class="scroll"><table class="tbl rntable"><thead><tr><th class="c">ที่</th><th>กิจกรรม</th><th>โรงเรียน</th><th>ผลการแข่งขัน</th><th>นักเรียน</th><th>ครูผู้ฝึกซ้อม</th></tr></thead><tbody>' +
        (body || '<tr><td colspan="6" class="muted">ยังไม่มีตัวแทน</td></tr>') + '</tbody></table></div></section>';
      return items;
    }
    $('#rnSchool').onchange = function (e) { rnOpt.school = e.target.value; draw(); };
    $('#rnUnoff').onchange = function (e) { rnOpt.unoff = e.target.checked; draw(); };
    $('#rnXlsx').onclick = function () {
      var rows = [];
      build().forEach(function (it) {
        it.students.concat(it.coaches).forEach(function (p) {
          rows.push({ 'กลุ่มสาระ': it.a.subject_group || '', 'กิจกรรม': it.a.name, 'ระดับชั้น': it.a.level || '', 'โรงเรียน': 'โรงเรียน' + it.r.school,
            'ผลการแข่งขัน': resultText(it), 'ประเภท': p.kind === 'ครูผู้ฝึกสอน' ? 'ครูผู้ฝึกซ้อม' : 'นักเรียน', 'คำนำหน้า': p.prefix || '', 'ชื่อ': p.first_name || '', 'นามสกุล': p.last_name || '' });
        });
      });
      download(rows, 'รายชื่อตัวแทนไปเขต' + (rnOpt.school ? '_' + schoolName(rnOpt.school) : ''));
    };
    draw();
  }

  // ---------- หน้า: ตารางแข่งขัน ----------
  var schFilter = { q: '', b: '' };
  function viewSchedule() {
    var acts = compActs();
    var buildings = uniq(acts.map(function (a) { return a.building || 'ไม่ระบุอาคาร'; }))
      .sort(function (x, y) { return x.localeCompare(y, 'th', { numeric: true }); });
    app.innerHTML = '<div class="stack"><div><h1>ตารางการแข่งขัน</h1><p class="muted" style="margin:4px 0 0">กิจกรรมแข่งที่อาคารและห้องไหน · กรรมการกด "กรอกผล" ของกิจกรรมตัวเองได้</p></div>' +
      '<section class="card pad row"><label class="f" style="flex:1 1 260px">ค้นหากิจกรรม<input type="search" id="sq" value="' + esc(schFilter.q) + '" placeholder="พิมพ์ชื่อกิจกรรม"></label>' +
      '<label class="f" style="flex:1 1 200px">อาคาร<select id="sb"><option value="">ทุกอาคาร</option>' + buildings.map(function (b) { return '<option' + (b === schFilter.b ? ' selected' : '') + '>' + esc(b) + '</option>'; }).join('') + '</select></label></section>' +
      '<section class="card"><div class="scroll"><table class="tbl" style="min-width:820px"><thead><tr><th>กิจกรรม</th><th>กลุ่มสาระ</th><th>อาคาร</th><th>ห้อง</th><th>สถานะผล</th><th class="r">กรรมการ</th></tr></thead><tbody id="schBody"></tbody></table></div></section></div>';
    function draw() {
      var q = schFilter.q.trim().toLowerCase();
      var html = buildings.filter(function (b) { return !schFilter.b || b === schFilter.b; }).map(function (b) {
        var list = acts.filter(function (a) {
          return (a.building || 'ไม่ระบุอาคาร') === b && (!q || a.name.toLowerCase().indexOf(q) >= 0);
        }).sort(function (x, y) { return String(x.room).localeCompare(String(y.room), 'th'); });
        if (!list.length) return '';
        return '<tr class="group"><td colspan="6">' + esc(b) + '</td></tr>' + list.map(function (a) {
          var btn = a.status === 'official' ? '<span class="small muted">ล็อกแล้ว</span>' :
            '<a class="btn btn-primary btn-sm" href="#/entry/' + encodeURIComponent(a.code) + '">' + (a.status === 'waiting' ? 'กรอกผล' : 'แก้ไขผล') + '</a>';
          return '<tr><td><b>' + esc(a.name) + '</b></td><td class="muted">' + esc(a.subject_group || '') + '</td><td>' + esc(b) + '</td><td><b>' + esc(a.room || '-') + '</b></td>' +
            '<td>' + statusPill(a.status) + '</td><td class="r">' + btn + '</td></tr>';
        }).join('');
      }).join('');
      $('#schBody').innerHTML = html || '<tr><td colspan="6" class="muted">ไม่พบกิจกรรม</td></tr>';
    }
    $('#sq').oninput = function (e) { schFilter.q = e.target.value; draw(); };
    $('#sb').onchange = function (e) { schFilter.b = e.target.value; draw(); };
    draw();
  }

  // ---------- รูปใบคะแนน ----------
  async function loadPhotos(code) {
    var res = await sb.from('score_photos').select('*').eq('activity_code', code).order('created_at');
    if (res.error) throw res.error;
    var photos = res.data;
    if (photos.length) {
      var urls = await sb.storage.from(BUCKET).createSignedUrls(photos.map(function (p) { return p.path; }), 3600);
      if (urls.error) throw urls.error;
      var map = {};
      urls.data.forEach(function (u) { map[u.path] = u.signedUrl; });
      photos.forEach(function (p) { p.url = map[p.path]; });
    }
    return photos;
  }
  // canDel = true จะมีปุ่ม "ลบรูปนี้" ใต้รูป (กรรมการลบได้เฉพาะรูปที่ตัวเองอัปโหลดและกิจกรรมยังไม่ยืนยัน, แอดมินลบได้ทุกรูป)
  function photosHtml(photos, canDel) {
    if (!photos.length) return '<p class="muted small">ยังไม่มีรูป</p>';
    var me = S.session && S.session.user.id;
    return '<div class="photos">' + photos.map(function (p, i) {
      var img = '<a href="' + esc(p.url || '#') + '" target="_blank" rel="noopener"><img src="' + esc(p.url || '') + '" alt="รูปใบคะแนนแผ่นที่ ' + (i + 1) + '"></a>';
      if (!canDel || !(isAdmin() || p.uploaded_by === me)) return img;
      return '<div class="photo-item">' + img + '<button type="button" class="btn btn-sm btn-danger photo-del" data-id="' + esc(p.id) + '">ลบรูปนี้</button></div>';
    }).join('') + '</div>';
  }
  async function deletePhoto(photo) {
    // ลบไฟล์ก่อน (สิทธิ์ลบไฟล์ตรวจจากแถวใน score_photos) แล้วค่อยลบแถว
    var rm = await sb.storage.from(BUCKET).remove([photo.path]);
    if (rm.error) throw rm.error;
    if (!rm.data || !rm.data.length) throw new Error('ไม่มีสิทธิ์ลบไฟล์รูปนี้ ติดต่อแอดมิน');
    var del = await sb.from('score_photos').delete().eq('id', photo.id).select('id');
    if (del.error) throw del.error;
    if (!del.data || !del.data.length) throw new Error('ไม่มีสิทธิ์ลบรูปนี้ ติดต่อแอดมิน');
  }
  // ผูกปุ่มลบใน root, getPhotos() คืนรายการรูปปัจจุบัน, onDone() เรียกหลังลบสำเร็จ, onErr(ข้อความ)
  function bindPhotoDelete(root, getPhotos, onDone, onErr) {
    $all('.photo-del', root).forEach(function (b) {
      b.onclick = async function () {
        var photo = getPhotos().filter(function (p) { return String(p.id) === b.getAttribute('data-id'); })[0];
        if (!photo || !confirm('ลบรูปใบคะแนนนี้? ลบแล้วกู้คืนไม่ได้')) return;
        b.disabled = true; b.textContent = 'กำลังลบ…';
        try { await deletePhoto(photo); await onDone(); }
        catch (err) { b.disabled = false; b.textContent = 'ลบรูปนี้'; onErr(errMsg(err)); }
      };
    });
  }
  // ย่อรูปก่อนอัปโหลด (ด้านยาวสุด 2000px) ให้ส่งไวขึ้นบนเน็ตมือถือ
  function shrink(file) {
    return new Promise(function (resolve) {
      if (!/^image\//.test(file.type) || file.type === 'image/gif') return resolve(file);
      var img = new Image();
      var url = URL.createObjectURL(file);
      img.onload = function () {
        var max = 2000, w = img.naturalWidth, h = img.naturalHeight;
        var k = Math.min(1, max / Math.max(w, h));
        var c = document.createElement('canvas');
        c.width = Math.round(w * k); c.height = Math.round(h * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        c.toBlob(function (b) { resolve(b || file); }, 'image/jpeg', 0.85);
      };
      img.onerror = function () { URL.revokeObjectURL(url); resolve(file); };
      img.src = url;
    });
  }
  async function uploadPhotos(code, files) {
    for (var i = 0; i < files.length; i++) {
      var blob = await shrink(files[i]);
      var path = code + '/' + Date.now() + '_' + Math.random().toString(36).slice(2, 8) + '.jpg';
      var up = await sb.storage.from(BUCKET).upload(path, blob, { contentType: blob.type || 'image/jpeg' });
      if (up.error) throw up.error;
      var ins = await sb.from('score_photos').insert({ activity_code: code, path: path });
      if (ins.error) throw ins.error;
    }
  }

  // ---------- ตารางกรอกคะแนน (ใช้ทั้งกรรมการและแอดมิน) ----------
  function scoreTableHtml(code, editable, cls) {
    var list = (S.entriesByAct[code] || []).slice().sort(function (a, b) { return schoolName(a.school_id).localeCompare(schoolName(b.school_id), 'th'); });
    return '<div class="scroll"><table class="tbl" style="min-width:720px"><thead><tr><th>โรงเรียน</th><th>คะแนนรวม (เต็ม 100)</th><th>ผลรางวัล</th><th>อันดับ</th><th>ตำแหน่งรางวัล</th></tr></thead><tbody>' +
      list.map(function (e) {
        var v = e.score == null ? '' : fmtScore(Number(e.score));
        return '<tr data-school="' + esc(e.school_id) + '"><td><b>' + esc(schoolName(e.school_id)) + '</b></td><td>' +
          (editable ? '<input type="number" class="score ' + (cls || '') + '" min="0" max="100" step="0.01" inputmode="decimal" value="' + esc(v) + '" aria-label="คะแนน ' + esc(schoolName(e.school_id)) + '" placeholder="ว่าง = ไม่เข้าร่วม">' : '<span class="num">' + (v || '—') + '</span>') +
          '</td><td class="m"></td><td class="k num" style="font-size:18px"></td><td class="w" style="white-space:nowrap;font-weight:600"></td></tr>';
      }).join('') + '</tbody></table></div>';
  }
  function readScores(root) {
    var out = {}, bad = [];
    $all('tr[data-school]', root).forEach(function (tr) {
      var id = tr.getAttribute('data-school');
      var inp = $('input', tr);
      var raw = inp ? inp.value.trim() : (tr.querySelector('.num').textContent.trim());
      if (raw === '' || raw === '—') { out[id] = null; return; }
      var n = Number(raw);
      if (isNaN(n) || n < 0 || n > 100) bad.push(schoolName(id));
      out[id] = n;
    });
    return { scores: out, bad: bad };
  }
  function recalc(root, byeMode) {
    var r = readScores(root);
    var rows = rankList(Object.keys(r.scores).map(function (k) { return { school_id: k, score: r.scores[k] }; }));
    var by = {};
    rows.forEach(function (x) { by[x.school_id] = x; });
    $all('tr[data-school]', root).forEach(function (tr) {
      var x = by[tr.getAttribute('data-school')];
      $('.m', tr).innerHTML = (byeMode && x.score == null) ? '<span class="small muted">ยังไม่ให้คะแนน</span>' : medalPill(x.medal);
      $('.k', tr).textContent = x.rank || '—';
      $('.w', tr).textContent = x.award;
    });
    var blanks = rows.filter(function (x) { return x.score == null; }).length;
    return { scores: r.scores, bad: r.bad, blanks: blanks, filled: rows.length - blanks };
  }

  // ---------- หน้า: กรรมการกรอกผล ----------
  async function viewEntry(code) {
    if (!isStaff()) return needLogin('กรรมการและแอดมิน');
    if (!code) {
      var open = compActs().filter(function (a) { return a.status !== 'official'; });
      app.innerHTML = '<div class="stack"><h1>เลือกกิจกรรมที่จะกรอกผล</h1><section class="card pad"><div class="actlist" style="max-height:none">' +
        (open.map(function (a) {
          return '<a class="actitem" href="#/entry/' + encodeURIComponent(a.code) + '"><span class="t">' + esc(a.name) + '</span><span class="s">' + esc(a.building || '') + ' · ' + esc(a.room || '') + ' ' + statusPill(a.status) + '</span></a>';
        }).join('') || '<p class="muted">ทุกกิจกรรมยืนยันผลแล้ว</p>') + '</div></section></div>';
      return;
    }
    var a = S.actByCode[code];
    if (!a) { app.innerHTML = '<div class="notice err">ไม่พบกิจกรรม</div>'; return; }
    if (isBye(a)) { app.innerHTML = '<div class="notice info">กิจกรรมนี้ชนะบาย ไม่ต้องกรอกผล</div>'; return; }
    var head = '<div><a href="#/schedule">← กลับไปตารางแข่งขัน</a><h1 style="margin-top:6px">กรอกผล: ' + esc(a.name) + '</h1>' +
      '<p class="muted" style="margin:4px 0 0">' + esc(a.building || '') + ' · ' + esc(a.room || '') + ' · ' + esc(a.subject_group || '') + ' ' + statusPill(a.status) + '</p></div>';
    if (a.status === 'official') {
      app.innerHTML = '<div class="stack">' + head + '<section class="card big-empty stack" style="align-items:center"><div style="font-size:40px" aria-hidden="true">🔒</div>' +
        '<h2>แอดมินยืนยันผลแล้ว · ล็อกคะแนน</h2><p class="muted" style="max-width:560px">กิจกรรมนี้เป็นผลทางการแล้ว กรรมการส่งผลเพิ่มหรือแก้คะแนนไม่ได้ ถ้าพบคะแนนผิด แจ้งแอดมินที่โต๊ะประมวลผล</p>' +
        '<a class="btn btn-primary" href="#/results/' + encodeURIComponent(code) + '">ดูผลทางการ</a></section></div>';
      return;
    }
    app.innerHTML = '<div class="stack">' + head + '<p class="muted">กำลังโหลดรูป…</p></div>';
    var photos = await loadPhotos(code);
    app.innerHTML = '<div class="stack">' + head +
      (a.status === 'returned' ? '<div class="notice err"><b>แอดมินส่งกลับให้แก้:</b> ' + esc(a.return_note || '') + '</div>' : '') +
      (a.status === 'unofficial' ? '<div class="notice warn">ส่งผลแล้ว ขึ้นหน้าเว็บเป็น "ผลไม่เป็นทางการ" · แก้แล้วกดส่งใหม่ได้จนกว่าแอดมินจะยืนยัน</div>' : '') +
      '<div class="layout"><section class="card col-main" id="scoreBox"><div class="card-head"><h2>1. กรอกคะแนนรวมตามใบคะแนน</h2><span class="small" id="fillInfo"></span></div>' + scoreTableHtml(code, true) + '</section>' +
      '<section class="card pad col-side stack"><div class="row between"><h2>2. แนบรูปใบคะแนน</h2><span class="small" style="color:#B91C1C;font-weight:700">ต้องแนบ</span></div>' +
      '<div id="photoList">' + photosHtml(photos, true) + '</div>' +
      '<label class="drop"><span style="font-size:30px" aria-hidden="true">📷</span><b>ถ่ายรูปหรือเลือกรูปใบคะแนน</b><span class="small muted">ถ่ายให้เห็นคะแนนและลายมือชื่อกรรมการครบ · เลือกได้หลายรูป</span>' +
      '<input type="file" id="photoIn" accept="image/*" multiple aria-label="เลือกรูปใบคะแนน"></label><div id="upMsg" class="small"></div></section></div>' +
      '<section class="card pad row between"><div class="muted" style="max-width:640px">กดส่งแล้ว ผลจะขึ้นหน้าเว็บเป็น <b style="color:var(--warn)">ผลไม่เป็นทางการ</b> และจะเป็นผลทางการเมื่อแอดมินตรวจกับใบคะแนนตัวจริงแล้วยืนยัน</div>' +
      '<button class="btn btn-ok" id="submitBtn">ส่งผล (ไม่เป็นทางการ)</button></section><div id="msg"></div></div>';
    var box = $('#scoreBox');
    function refresh() {
      var r = recalc(box);
      var info = $('#fillInfo');
      info.textContent = r.blanks ? 'ช่องว่าง ' + r.blanks + ' โรงเรียน จะบันทึกเป็น "ไม่เข้าร่วม"' : 'กรอกครบแล้ว';
      info.style.color = r.blanks ? '#B45309' : '#166534';
      var btn = $('#submitBtn');
      var ok = photos.length > 0 && r.filled > 0 && !r.bad.length;
      btn.disabled = !ok;
      btn.textContent = !r.filled ? 'กรอกคะแนนก่อน' : r.bad.length ? 'คะแนนต้องอยู่ระหว่าง 0–100' : !photos.length ? 'แนบรูปใบคะแนนก่อนส่ง' : 'ส่งผล (ไม่เป็นทางการ)';
      return r;
    }
    box.addEventListener('input', refresh);
    refresh();
    function drawPhotos() {
      $('#photoList').innerHTML = photosHtml(photos, true);
      bindPhotoDelete($('#photoList'), function () { return photos; }, async function () {
        photos = await loadPhotos(code);
        drawPhotos(); refresh();
        $('#upMsg').innerHTML = '<span style="color:var(--ok)">ลบรูปแล้ว</span>';
      }, function (m) { $('#upMsg').innerHTML = '<span style="color:#B91C1C">ลบไม่สำเร็จ: ' + esc(m) + '</span>'; });
    }
    drawPhotos();
    $('#photoIn').onchange = async function (e) {
      var files = Array.prototype.slice.call(e.target.files || []);
      if (!files.length) return;
      var m = $('#upMsg');
      m.textContent = 'กำลังอัปโหลด ' + files.length + ' รูป…';
      try {
        await uploadPhotos(code, files);
        photos = await loadPhotos(code);
        drawPhotos();
        m.innerHTML = '<span style="color:var(--ok)">อัปโหลดแล้ว</span>';
      } catch (err) { m.innerHTML = '<span style="color:#B91C1C">อัปโหลดไม่สำเร็จ: ' + esc(errMsg(err)) + '</span>'; }
      e.target.value = '';
      refresh();
    };
    $('#submitBtn').onclick = async function () {
      var r = refresh();
      if (this.disabled) return;
      if (r.blanks && !confirm('มี ' + r.blanks + ' โรงเรียนที่ไม่มีคะแนน จะบันทึกเป็น "ไม่เข้าร่วม" ยืนยันส่งผล?')) return;
      this.disabled = true; this.textContent = 'กำลังส่ง…';
      var res = await sb.rpc('submit_scores', { p_activity: code, p_scores: r.scores });
      if (res.error) { $('#msg').innerHTML = '<div class="notice err">ส่งไม่สำเร็จ: ' + esc(res.error.message) + '</div>'; refresh(); return; }
      await loadData(true);
      app.innerHTML = '<div class="stack">' + head.replace(statusPill(a.status), statusPill('unofficial')) + '<section class="card big-empty stack" style="align-items:center"><div style="font-size:40px" aria-hidden="true">✅</div>' +
        '<h2>ส่งผลแล้ว</h2><p class="muted" style="max-width:560px">ผลขึ้นหน้าเว็บเป็น "ผลไม่เป็นทางการ" แล้ว กรุณานำใบคะแนนตัวจริงส่งที่โต๊ะประมวลผล · แก้ได้จนกว่าแอดมินจะยืนยัน</p>' +
        '<div class="row" style="justify-content:center"><a class="btn btn-primary" href="#/results/' + encodeURIComponent(code) + '">ดูผลบนหน้าเว็บ</a><a class="btn" href="#/schedule">กลับไปตารางแข่งขัน</a></div></section></div>';
    };
  }

  // ---------- หน้า: แอดมินยืนยันผล ----------
  // แอดมินให้คะแนนรายการชนะบาย (บันทึกแล้วเป็นผลทางการทันที และยังไปเขตทุกกรณี)
  async function drawByeScore(a) {
    var code = a.code;
    var logs = ((await sb.from('audit_log').select('*').eq('activity_code', code).order('created_at', { ascending: false })).data) || [];
    var d = $('#vdetail');
    d.innerHTML = '<div class="card-head"><div><div class="small muted">รายการชนะบาย · ' + esc(a.subject_group || '') + '</div><h2 style="font-size:22px">' + esc(a.name) + '</h2></div>' +
      (scoredBye(a) ? '<span class="pill s-ok">ให้คะแนนแล้ว · ผลทางการ</span>' : '<span class="pill s-idle">ยังไม่ให้คะแนน</span>') + '</div>' +
      '<div class="pad"><div class="notice info small">ให้คะแนนแล้วจะเป็น<b>ผลทางการทันที</b>: ขึ้นหน้าประกาศผล นับในตารางเหรียญ และเกียรติบัตรได้รางวัลตามคะแนน · โรงเรียนนี้<b>ยังเป็นตัวแทนไปเขตทุกกรณี</b> · ลบคะแนนให้ว่างแล้วบันทึก = กลับเป็นชนะบายแบบไม่ระบุเหรียญ</div></div>' +
      '<div id="vscore">' + scoreTableHtml(code, true, 'edit') + '</div>' +
      '<div class="card-foot row between"><span class="small muted">ช่องว่าง = ยังไม่ให้คะแนน</span><button class="btn btn-ok" id="byeSave">บันทึกคะแนน</button></div><div id="vmsg" class="pad" style="padding-top:0"></div>' +
      (logs.length ? '<div class="card-foot" style="background:#F8FAFC"><b>ประวัติ</b><ul class="log" style="margin-top:8px">' + logs.map(function (l) {
        return '<li><span class="muted">' + fmtTime(l.created_at) + '</span><b>' + esc(l.actor_name || '') + '</b><span>' + esc(l.action) + ' · ' + esc(l.detail || '') + '</span></li>';
      }).join('') + '</ul></div>' : '');
    var box = $('#vscore');
    recalc(box, true);
    box.addEventListener('input', function () { recalc(box, true); });
    $('#byeSave').onclick = async function () {
      var r = recalc(box, true);
      if (r.bad.length) { $('#vmsg').innerHTML = '<div class="notice err">คะแนนต้องอยู่ระหว่าง 0–100</div>'; return; }
      this.disabled = true;
      var x = await sb.rpc('admin_score_bye', { p_activity: code, p_scores: r.scores });
      if (x.error) { this.disabled = false; $('#vmsg').innerHTML = '<div class="notice err">' + esc(x.error.message) + '</div>'; return; }
      await loadData(true); route(true);
    };
  }

  async function viewVerify(code) {
    if (!isAdmin()) return needLogin('แอดมิน');
    var order = { unofficial: 0, returned: 1, official: 2 };
    var queue = compActs().filter(function (a) { return a.status !== 'waiting'; })
      .sort(function (x, y) { return order[x.status] - order[y.status] || String(y.submitted_at || '').localeCompare(String(x.submitted_at || '')); });
    if (!code && queue.length) code = queue[0].code;
    var byeList = S.activities.filter(isBye);
    var pending = compActs().filter(function (a) { return a.status === 'unofficial'; }).length;
    var done = compActs().filter(function (a) { return a.status === 'official'; }).length;
    app.innerHTML = '<div class="stack"><div class="row between"><div><h1>ตรวจและยืนยันผล</h1><p class="muted" style="margin:4px 0 0">เทียบคะแนนกับรูปใบคะแนนและใบตัวจริง แล้วกดยืนยันให้เป็นผลทางการ</p></div>' +
      '<div class="row"><span class="pill s-warn">รอตรวจ ' + pending + '</span><span class="pill s-ok">ยืนยันแล้ว ' + done + '</span><button class="btn btn-sm" id="rf">รีเฟรช</button></div></div>' +
      '<div class="layout"><aside class="card pad col-side"><div class="actlist">' +
      (queue.map(function (a) {
        return '<a class="actitem' + (a.code === code ? ' sel' : '') + '" href="#/verify/' + encodeURIComponent(a.code) + '"><span class="t">' + esc(a.name) + '</span><span class="s">ส่ง ' + fmtTime(a.submitted_at) + ' ' + statusPill(a.status) + '</span></a>';
      }).join('') || '<p class="muted">ยังไม่มีกิจกรรมที่กรรมการส่งผล</p>') +
      '</div><details class="byebox"' + (isBye(S.actByCode[code]) ? ' open' : '') + '><summary><b>รายการชนะบาย</b> <span class="small muted">(' + byeList.length + ' รายการ · แอดมินให้คะแนนเองได้)</span></summary><div class="actlist" style="margin-top:8px">' +
      byeList.map(function (a) {
        return '<a class="actitem' + (a.code === code ? ' sel' : '') + '" href="#/verify/' + encodeURIComponent(a.code) + '"><span class="t">' + esc(a.name) + '</span><span class="s">' +
          esc((S.entriesByAct[a.code] || []).map(function (e) { return schoolName(e.school_id); }).join(', ')) + ' ' +
          (scoredBye(a) ? '<span class="pill s-ok">ให้คะแนนแล้ว</span>' : '<span class="pill s-idle">ยังไม่ให้คะแนน</span>') + '</span></a>';
      }).join('') + '</div></details>' +
      '</aside><section class="card col-main" id="vdetail">' + (code ? '<p class="pad muted">กำลังโหลด…</p>' : '<div class="big-empty muted">เลือกกิจกรรมทางซ้าย</div>') + '</section></div></div>';
    $('#rf').onclick = function () { route(true); };
    if (!code) return;
    var a = S.actByCode[code];
    if (!a) return;
    if (isBye(a)) return drawByeScore(a);
    var res = await Promise.all([loadPhotos(code), sb.from('audit_log').select('*').eq('activity_code', code).order('created_at', { ascending: false })]);
    var photos = res[0], logs = (res[1].data || []);
    var editing = false;
    function draw() {
      var d = $('#vdetail');
      var actions;
      if (a.status === 'unofficial' && !editing) {
        actions = '<div class="row between" style="width:100%"><span class="small" style="color:var(--warn);font-weight:600">ตอนนี้หน้าเว็บแสดงเป็น "ผลไม่เป็นทางการ"</span>' +
          '<div class="row"><button class="btn btn-danger" id="retBtn">ส่งกลับให้กรรมการแก้</button><button class="btn btn-sm btn-warn" id="editBtn">แอดมินแก้คะแนนเอง</button><button class="btn btn-ok" id="okBtn">ยืนยันเป็นผลทางการ</button></div></div>';
      } else if (a.status === 'official' && !editing) {
        actions = '<div class="row between" style="width:100%"><span><b style="color:var(--ok)">ยืนยันแล้ว เป็นผลทางการ · ล็อกคะแนนแล้ว</b><br><span class="small muted">กรรมการส่งเพิ่มหรือแก้ไม่ได้แล้ว แก้ได้เฉพาะแอดมิน</span></span>' +
          '<button class="btn btn-warn" id="editBtn">แก้ไขคะแนน (เฉพาะแอดมิน)</button></div>';
      } else if (editing) {
        actions = '<div class="row" style="width:100%;align-items:flex-end"><label class="f" style="flex:1 1 320px;color:var(--warn);font-weight:600">เหตุผลที่แก้ไข (ต้องกรอก)<input type="text" id="reason" placeholder="เช่น กรอกคะแนนสลับโรงเรียน ตรวจกับใบคะแนนแล้ว"></label>' +
          '<button class="btn" id="cancelBtn">ยกเลิก</button><button class="btn btn-ok" id="saveBtn">บันทึกการแก้ไข</button></div>';
      } else {
        actions = '<span class="muted">' + (a.status === 'returned' ? 'ส่งกลับให้กรรมการแก้แล้ว: ' + esc(a.return_note || '') : '') + '</span><button class="btn btn-warn" id="editBtn">แอดมินแก้คะแนนเอง</button>';
      }
      d.innerHTML = '<div class="card-head"><div><div class="small muted">' + esc(a.building || '') + ' · ' + esc(a.room || '') + ' · ส่งผล ' + fmtTime(a.submitted_at) + '</div><h2 style="font-size:22px">' + esc(a.name) + '</h2></div>' + statusPill(a.status) + '</div>' +
        '<div class="pad stack"><div><b>รูปใบคะแนนที่แนบ (' + photos.length + ' รูป)</b> <span class="small muted">กดที่รูปเพื่อดูขนาดเต็ม</span></div><div id="vphotos">' + photosHtml(photos, true) + '</div></div>' +
        '<div id="vscore">' + scoreTableHtml(code, editing, 'edit') + '</div>' +
        (a.status === 'unofficial' && !editing ? '<div class="pad" style="padding-top:0"><label class="f">หมายเหตุ (ถ้าส่งกลับให้กรรมการแก้)<textarea id="note" rows="2" placeholder="เช่น คะแนนโรงเรียน... ไม่ตรงกับใบ"></textarea></label></div>' : '') +
        '<div class="card-foot row between">' + actions + '</div><div id="vmsg" class="pad" style="padding-top:0"></div>' +
        (!editing ? '<div class="card-foot row between" style="background:#FEF2F2"><span class="small" style="color:#991B1B;max-width:560px">ล้างผลกิจกรรมนี้: ลบคะแนน รูปใบคะแนน และประวัติทั้งหมด กลับเป็น "ยังไม่ส่งผล" (ใช้ตอนทดสอบระบบ) · กู้คืนไม่ได้</span>' +
          '<button class="btn btn-sm btn-danger" id="resetBtn">ล้างผลกิจกรรมนี้</button></div>' : '') +
        (logs.length ? '<div class="card-foot" style="background:#F8FAFC"><b>ประวัติการส่ง ยืนยัน และแก้ไข</b><ul class="log" style="margin-top:8px">' + logs.map(function (l) {
          return '<li><span class="muted">' + fmtTime(l.created_at) + '</span><b>' + esc(l.actor_name || '') + '</b><span>' + esc(l.action) + (l.action === 'กรรมการส่งผล' ? '' : ' · ' + esc(l.detail || '')) + '</span></li>';
        }).join('') + '</ul></div>' : '');
      recalc($('#vscore'));
      bindPhotoDelete($('#vphotos'), function () { return photos; }, async function () {
        photos = await loadPhotos(code); draw(); msg('<div class="notice ok">ลบรูปแล้ว</div>');
      }, function (m) { msg('<div class="notice err">ลบไม่สำเร็จ: ' + esc(m) + '</div>'); });
      if (editing) $('#vscore').addEventListener('input', function () { recalc($('#vscore')); });
      bind();
    }
    function msg(html) { $('#vmsg').innerHTML = html; }
    async function after() { await loadData(true); route(true); }
    function bind() {
      var b;
      if ((b = $('#resetBtn'))) b.onclick = async function () {
        if (!confirm('ล้างผลกิจกรรม "' + a.name + '"?\nคะแนน รูปใบคะแนน และประวัติจะถูกลบทั้งหมด กลับเป็น "ยังไม่ส่งผล"')) return;
        if (!confirm('ยืนยันอีกครั้ง: ลบแล้วกู้คืนไม่ได้')) return;
        this.disabled = true; this.textContent = 'กำลังล้าง…';
        if (photos.length) {
          var rm = await sb.storage.from(BUCKET).remove(photos.map(function (p) { return p.path; }));
          if (rm.error) { this.disabled = false; this.textContent = 'ล้างผลกิจกรรมนี้'; return msg('<div class="notice err">ลบไฟล์รูปไม่สำเร็จ: ' + esc(rm.error.message) + '</div>'); }
        }
        var x = await sb.rpc('admin_reset_activity', { p_activity: code });
        if (x.error) { this.disabled = false; this.textContent = 'ล้างผลกิจกรรมนี้'; return msg('<div class="notice err">ล้างผลไม่สำเร็จ: ' + esc(x.error.message) + '</div>'); }
        await loadData(true);
        location.hash = '#/verify';
        route(true);
      };
      if ((b = $('#okBtn'))) b.onclick = async function () {
        if (!confirm('ยืนยันผลกิจกรรมนี้เป็นผลทางการ? หลังยืนยัน กรรมการจะแก้ไม่ได้')) return;
        var r = await sb.rpc('confirm_activity', { p_activity: code });
        if (r.error) return msg('<div class="notice err">' + esc(r.error.message) + '</div>');
        after();
      };
      if ((b = $('#retBtn'))) b.onclick = async function () {
        var note = $('#note').value.trim();
        if (!note) return msg('<div class="notice err">กรุณาเขียนหมายเหตุว่าต้องแก้อะไร</div>');
        var r = await sb.rpc('return_activity', { p_activity: code, p_note: note });
        if (r.error) return msg('<div class="notice err">' + esc(r.error.message) + '</div>');
        after();
      };
      if ((b = $('#editBtn'))) b.onclick = function () { editing = true; draw(); };
      if ((b = $('#cancelBtn'))) b.onclick = function () { editing = false; draw(); };
      if ((b = $('#saveBtn'))) b.onclick = async function () {
        var reason = $('#reason').value.trim();
        if (!reason) return msg('<div class="notice err">กรุณาเขียนเหตุผลที่แก้ไข</div>');
        var r = recalc($('#vscore'));
        if (r.bad.length) return msg('<div class="notice err">คะแนนต้องอยู่ระหว่าง 0–100: ' + esc(r.bad.join(', ')) + '</div>');
        var x = await sb.rpc('admin_edit_scores', { p_activity: code, p_scores: r.scores, p_reason: reason });
        if (x.error) return msg('<div class="notice err">' + esc(x.error.message) + '</div>');
        after();
      };
    }
    draw();
  }

  // ---------- ส่งออก Excel ----------
  function download(rows, name) {
    if (!rows.length) { alert('ไม่มีข้อมูลให้ส่งออก'); return; }
    if (window.XLSX) {
      var ws = XLSX.utils.json_to_sheet(rows);
      var wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'ข้อมูล');
      XLSX.writeFile(wb, name + '.xlsx');
      return;
    }
    // สำรอง: CSV (มี BOM ให้ Excel อ่านภาษาไทยได้)
    var keys = Object.keys(rows[0]);
    var csv = [keys.join(',')].concat(rows.map(function (r) {
      return keys.map(function (k) { var v = r[k] == null ? '' : String(r[k]); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(',');
    })).join('\r\n');
    var blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
  }

  // ---------- หน้า: ไฟล์เกียรติบัตร ----------
  async function viewExport() {
    if (!isAdmin()) return needLogin('แอดมิน');
    app.innerHTML = '<div class="stack"><h1>ส่งออกข้อมูลสำหรับทำเกียรติบัตร</h1>' +
      '<div class="layout"><section class="card pad col-side stack">' +
      '<fieldset style="border:0;margin:0;padding:0" class="stack"><legend class="small muted">เกียรติบัตรสำหรับ</legend>' +
      '<label><input type="checkbox" id="kStu" checked> นักเรียน</label><label><input type="checkbox" id="kCoach" checked> ครูผู้ฝึกสอน</label></fieldset>' +
      '<label class="f">โรงเรียน<select id="xSchool"><option value="">ทุกโรงเรียน</option>' + S.schools.map(function (s) { return '<option value="' + esc(s.id) + '">' + esc(s.name) + '</option>'; }).join('') + '</select></label>' +
      '<label class="f">กิจกรรม<select id="xAct"><option value="">ทุกกิจกรรม</option>' + S.activities.map(function (a) { return '<option value="' + esc(a.code) + '">' + esc(a.name) + '</option>'; }).join('') + '</select></label>' +
      '<label class="f">รางวัล<select id="xMedal"><option value="all">ทุกรางวัล (รวมเข้าร่วม)</option><option value="medal">เฉพาะเหรียญทอง เงิน ทองแดง</option></select></label>' +
      '<label><input type="checkbox" id="xUnoff"> รวมกิจกรรมที่ยังไม่เป็นทางการ</label>' +
      '<label><input type="checkbox" id="xBye" checked> รวมรายการชนะบาย (เกียรติบัตร: เหรียญทอง ชนะเลิศ)</label>' +
      '<div class="row"><label class="f" style="flex:1">เลขที่ขึ้นต้น<input type="text" id="xPre" value="' + esc(cfg.CERT_PREFIX || '') + '"></label><label class="f" style="width:110px">เริ่มที่<input type="number" id="xStart" value="1" min="1"></label></div>' +
      '<button class="btn btn-primary" id="xGo">ดาวน์โหลดไฟล์เกียรติบัตร (.xlsx)</button>' +
      '<button class="btn" id="xAll">ดาวน์โหลดผลทุกกิจกรรม (.xlsx)</button><p class="small muted" id="xInfo"></p></section>' +
      '<section class="card col-main"><div class="card-head"><h2>ตัวอย่าง 8 แถวแรก</h2></div><div class="scroll" id="xPrev"><p class="pad muted">กำลังโหลด…</p></div></section></div></div>';
    var parts = await fetchAll('participants', function (q) { return q.order('activity_code').order('school_id').order('id'); });
    function build() {
      var kinds = [];
      if ($('#kStu').checked) kinds.push('นักเรียน');
      if ($('#kCoach').checked) kinds.push('ครูผู้ฝึกสอน');
      var sch = $('#xSchool').value, act = $('#xAct').value, medalOnly = $('#xMedal').value === 'medal', unoff = $('#xUnoff').checked;
      var pre = $('#xPre').value, n = parseInt($('#xStart').value, 10) || 1, digits = cfg.CERT_DIGITS || 4;
      var rankCache = {};
      var out = [];
      parts.forEach(function (p) {
        var a = S.actByCode[p.activity_code];
        if (!a || kinds.indexOf(p.kind) < 0) return;
        if (sch && p.school_id !== sch) return;
        if (act && p.activity_code !== act) return;
        if (isBye(a) && !$('#xBye').checked) return;
        if (isBye(a) && !scoredBye(a)) {
          out.push({
            'เลขที่': pre + String(n++).padStart(digits, '0'), 'ประเภท': p.kind, 'คำนำหน้า': p.prefix || '', 'ชื่อ': p.first_name || '', 'นามสกุล': p.last_name || '',
            'โรงเรียน': 'โรงเรียน' + schoolName(p.school_id), 'กิจกรรม': a.name, 'กลุ่มสาระ': a.subject_group || '', 'ระดับชั้น': a.level || '',
            'รางวัล': 'เหรียญทอง', 'ตำแหน่งรางวัล': 'ชนะเลิศ', 'คะแนน': '', 'สถานะผล': 'ชนะบาย'
          });
          return;
        }
        if (!(a.status === 'official' || (unoff && a.status === 'unofficial'))) return;
        var rr = rankCache[a.code] || (rankCache[a.code] = ranked(a.code));
        var r = rr.filter(function (x) { return x.school_id === p.school_id; })[0];
        if (!r || r.score == null) return;
        if (medalOnly && r.medal === 'เข้าร่วม') return;
        out.push({
          'เลขที่': pre + String(n++).padStart(digits, '0'), 'ประเภท': p.kind, 'คำนำหน้า': p.prefix || '', 'ชื่อ': p.first_name || '', 'นามสกุล': p.last_name || '',
          'โรงเรียน': 'โรงเรียน' + schoolName(p.school_id), 'กิจกรรม': a.name, 'กลุ่มสาระ': a.subject_group || '', 'ระดับชั้น': a.level || '',
          'รางวัล': r.medal, 'ตำแหน่งรางวัล': r.award === '—' ? '' : r.award, 'คะแนน': r.score, 'สถานะผล': STATUS[a.status].text
        });
      });
      return out;
    }
    function preview() {
      var rows = build();
      $('#xInfo').textContent = 'พร้อมส่งออก ' + rows.length + ' รายชื่อ';
      if (!rows.length) { $('#xPrev').innerHTML = '<p class="pad muted">ไม่มีข้อมูลตามเงื่อนไข (ต้องใส่รายชื่อในตาราง participants และกิจกรรมต้องมีผลแล้ว)</p>'; return; }
      var keys = Object.keys(rows[0]);
      $('#xPrev').innerHTML = '<table class="tbl" style="min-width:1000px"><thead><tr>' + keys.map(function (k) { return '<th>' + esc(k) + '</th>'; }).join('') + '</tr></thead><tbody>' +
        rows.slice(0, 8).map(function (r) { return '<tr>' + keys.map(function (k) { return '<td>' + esc(r[k]) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table>';
    }
    $all('#app input, #app select').forEach(function (el) { el.addEventListener('change', preview); el.addEventListener('input', preview); });
    $('#xGo').onclick = function () { download(build(), 'เกียรติบัตร_ศิลปหัตถกรรม74'); };
    $('#xAll').onclick = function () {
      var rows = [];
      S.activities.forEach(function (a) {
        if (!announced(a)) return;
        ranked(a.code).forEach(function (r) {
          rows.push({ 'รหัสกิจกรรม': a.code, 'กิจกรรม': a.name, 'กลุ่มสาระ': a.subject_group || '', 'ระดับชั้น': a.level || '', 'โรงเรียน': r.school,
            'คะแนน': r.score, 'อันดับ': r.rank || '', 'รางวัล': r.medal, 'ตำแหน่งรางวัล': r.award === '—' ? '' : r.award, 'ตัวแทนไปเขต': r.rep ? 'ใช่' : '', 'สถานะผล': STATUS[a.status].text });
        });
      });
      download(rows, 'ผลการแข่งขันทุกกิจกรรม_ศิลปหัตถกรรม74');
    };
    preview();
  }

  // ---------- หน้า: เข้าสู่ระบบ ----------
  function viewLogin() {
    if (S.session) {
      app.innerHTML = '<div class="card pad stack center"><h1>เข้าสู่ระบบแล้ว</h1><p>' + esc(shortUser(S.session.user.email)) + '</p>' +
        (S.profile ? '' : '<p class="notice err">บัญชีนี้ยังไม่มีสิทธิ์ในระบบ ให้แอดมินตรวจตาราง profiles</p>') +
        '<p><a class="btn btn-primary" href="' + (isAdmin() ? '#/verify' : '#/schedule') + '">ไปต่อ</a></p></div>';
      return;
    }
    app.innerHTML = '<form class="card pad stack" id="lf" style="max-width:420px;margin:24px auto"><h1>เข้าสู่ระบบ</h1><p class="muted" style="margin:0">สำหรับกรรมการและแอดมิน · ขอชื่อผู้ใช้และรหัสผ่านจากแอดมิน</p>' +
      '<label class="f">ชื่อผู้ใช้ (หรืออีเมล)<input type="text" id="le" required autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="เช่น judge"></label>' +
      '<label class="f">รหัสผ่าน<input type="password" id="lp" required autocomplete="current-password"></label>' +
      '<button class="btn btn-primary" type="submit">เข้าสู่ระบบ</button><div id="lmsg"></div></form>';
    $('#lf').onsubmit = async function (e) {
      e.preventDefault();
      $('#lmsg').innerHTML = '<span class="muted">กำลังเข้าสู่ระบบ…</span>';
      var r = await sb.auth.signInWithPassword({ email: toEmail($('#le').value), password: $('#lp').value });
      if (r.error) { $('#lmsg').innerHTML = '<div class="notice err">เข้าสู่ระบบไม่สำเร็จ: ตรวจชื่อผู้ใช้และรหัสผ่าน</div>'; return; }
      await loadProfile();
      location.hash = isAdmin() ? '#/verify' : '#/schedule';
    };
  }

  // ---------- ตัวเลือกหน้า ----------
  var busy = false, again = false;
  async function route(force) {
    if (busy) { again = true; return; }
    busy = true;
    var h = location.hash.replace(/^#\/?/, '');
    var parts = h.split('/');
    var page = parts[0] || 'home';
    var arg = parts[1] ? decodeURIComponent(parts[1]) : '';
    var arg2 = parts[2] ? decodeURIComponent(parts[2]) : '';
    setNav(page === 'repnames' ? 'reps' : page);
    try {
      if (page !== 'login') await loadData(force === true);
      switch (page) {
        case 'results': viewResults(arg, arg2); break;
        case 'reps': await viewReps(); break;
        case 'school': viewSchool(arg); break;
        case 'repnames': await viewRepNames(); break;
        case 'schedule': viewSchedule(); break;
        case 'entry': await viewEntry(arg); break;
        case 'verify': await viewVerify(arg); break;
        case 'export': await viewExport(); break;
        case 'login': viewLogin(); break;
        default: viewHome();
      }
    } catch (e) { showError(e); }
    busy = false;
    if (again) { again = false; route(false); }
  }

  window.addEventListener('hashchange', function () { route(false); });
  sb.auth.onAuthStateChange(function (event) {
    if (event === 'SIGNED_OUT' || event === 'SIGNED_IN') {
      setTimeout(function () { loadProfile(); }, 0);
    }
  });

  // รีเฟรชอัตโนมัติเฉพาะหน้าสาธารณะ (ไม่รบกวนตอนกรอกคะแนน)
  if (cfg.AUTO_REFRESH_SECONDS > 0) {
    setInterval(function () {
      var page = (location.hash.replace(/^#\/?/, '').split('/')[0]) || 'home';
      var typing = document.activeElement && /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName);
      if (['home', 'results', 'reps', 'schedule'].indexOf(page) >= 0 && !document.hidden && !typing) route(true);
    }, cfg.AUTO_REFRESH_SECONDS * 1000);
  }

  loadProfile().then(function () { route(false); }, function (e) { showError(e); });
})();
