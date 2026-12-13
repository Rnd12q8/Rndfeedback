// خادم وهمي في الذاكرة لاختبار الواجهة محلياً (يحاكي سلوك الخادم الحقيقي). لا يُنشر.
(function () {
  const D = ['المدير العام','إدارة مسرح الجريمة','إدارة المختبرات الجنائية','إدارة الاستعراف','إدارة مكافحة التزييف والتزوير','إدارة تحقيق الشخصية والبحث الآلي','إدارة الرقابة النوعية','إدارة الطب الشرعي','إدارة الخدمات المالية والإدارية والصيانة','إدارة العمليات','البحث والتطوير'];
  const st = { reqs: [], rd: [], msgs: [], audit: [], notes: [], idents: {}, n: 141, me: null, listener: null, calls: [], settings: { reveal_identity_enabled: true, sla_ack_hours: 48, sla_resolve_days: 14, reminder_hours: 24 }, mfa: false,
    users: [
      { user_id: '11111111-1111-4111-8111-111111111111', full_name: 'مدير النظام', role: 'system_admin', dept_id: null, can_reveal: true, active: true, email: 'admin@example.gov', pw: 'pw1' },
      { user_id: '22222222-2222-4222-8222-222222222222', full_name: 'مدير النظام ٢', role: 'system_admin', dept_id: null, can_reveal: false, active: true, email: 'admin2@example.gov', pw: 'pw2' },
      { user_id: '33333333-3333-4333-8333-333333333333', full_name: 'إدارة المختبرات الجنائية', role: 'dept_rep', dept_id: 3, can_reveal: false, active: true, email: 'labs@example.gov', pw: 'pw3' }
    ] };
  const uuid = () => 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => (Math.random() * 16 | 0).toString(16));
  const log = (action, request_id, dept_id) => st.audit.unshift({ at: new Date().toISOString(), actor_name: st.me ? st.me.full_name : null, action, request_id, dept_id: dept_id || null });
  const notify = (title, request_id, urgent, uid) => { const n = { id: st.notes.length + 1, kind: 'x', request_id, title, urgent: !!urgent, created_at: new Date().toISOString(), read_at: null, user_id: uid }; st.notes.push(n); return n; };
  const norm = (c) => c.toUpperCase().replace(/[^A-Z0-9]/g, '');
  window.__fake = st;
  window.APP_API = {
    async depts() { return D.map((name, i) => ({ id: i + 1, name })); },
    async submit(p) {
      st.calls.push(['submit', p]);
      if (p.website) return { status: 200, ok: true, data: { ok: true, code: 'RND-FAKE-FAKE-FAKE-FAKE', ref: 'RND-0000' } };
      const e = {};
      if (!p.body) e.body = 'اكتب نص الطلب';
      if (p.who !== 'employee' && !(p.identity && p.identity.name)) e.name = 'اكتب الاسم الثلاثي';
      if (Object.keys(e).length) return { status: 422, ok: false, data: { error: 'validation', errors: e } };
      const id = uuid(), ref = 'RND-' + String(++st.n).padStart(4, '0'), code = 'RND-ABCD-EFGH-JKLM-' + String(st.n).slice(-4).padEnd(4, 'X');
      const sens = p.category === 'سلوك أو مخالفة';
      st.reqs.push({ id, ref, type: p.type, category: p.category, is_sensitive: sens, scope: p.scope, body: p.body, submitter_kind: p.who, identity_disclosed: p.who !== 'employee' || p.anonymous === false, status: 'new', priority: 'normal', first_opened_at: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), code: norm(code) });
      if (p.identity && Object.keys(p.identity).length) st.idents[id] = p.identity;
      (p.dept_ids || []).forEach((d) => st.rd.push({ id: uuid(), request_id: id, dept_id: d, origin: 'submitter', status: 'targeted' }));
      st.users.filter((u) => u.role === 'system_admin').forEach((u) => { const n = notify(sens ? 'طلب جديد (مسار مغلق)' : (p.type === 'complaint' ? 'شكوى جديدة ' : 'اقتراح جديد ') + ref, sens ? null : id, sens, u.user_id); if (st.me && st.me.user_id === u.user_id && st.listener) st.listener(n); });
      return { status: 200, ok: true, data: { ok: true, code, ref } };
    },
    async track(code) {
      const r = st.reqs.find((x) => x.code === norm(code)); if (!r) return { status: 404, ok: false, data: { found: false } };
      return { status: 200, ok: true, data: { found: true, request: { ref: r.ref, type: r.type, status: r.status === 'new' ? 'received' : (r.status === 'forwarded' ? 'in_review' : r.status), created_at: r.created_at, updated_at: r.updated_at, rated: !!r.rated, files: (st.files || []).filter((x) => x.request_id === r.id).length, messages: st.msgs.filter((m) => m.request_id === r.id && m.kind !== 'internal').map((m) => ({ kind: m.kind, body: m.body, at: m.created_at })) } } };
    },
    async rate(code, rating, comment) {
      const r = st.reqs.find((x) => x.code === norm(code)); if (!r) return { status: 404, ok: false, data: { found: false } };
      if (!['resolved', 'closed'].includes(r.status)) return { status: 409, ok: false, data: { error: 'not_resolved' } };
      if (r.rated) return { status: 409, ok: false, data: { error: 'already_rated' } };
      r.rated = true; (st.fb = st.fb || []).push({ request_id: r.id, rating, comment, created_at: new Date().toISOString() });
      st.calls.push(['rate', rating]); return { status: 200, ok: true, data: { ok: true } };
    },
    async attach(code, data, mime) {
      const r = st.reqs.find((x) => x.code === norm(code)); if (!r) return { status: 404, ok: false, data: { error: 'not_found' } };
      st.files = st.files || []; if (st.files.filter((x) => x.request_id === r.id).length >= 5) return { status: 409, ok: false, data: { error: 'too_many' } };
      st.files.push({ id: uuid(), request_id: r.id, mime: mime || 'image/jpeg', size: data.length, created_at: new Date().toISOString(), data });
      return { status: 200, ok: true, data: { ok: true } };
    },
    async files(id) { return (st.files || []).filter((x) => x.request_id === id).map((x) => ({ id: x.id, mime: x.mime, size: x.size, created_at: x.created_at })); },
    async fileUrl(fid) { const x = (st.files || []).find((y) => y.id === fid); if (!x) return { status: 404, ok: false, data: {} }; log('file_viewed', x.request_id); return { status: 200, ok: true, data: { url: 'data:' + x.mime + ';base64,' + x.data, mime: x.mime } }; },
    async feedback() { return (st.fb || []).slice(); },
    async trackReply(code, message) {
      const r = st.reqs.find((x) => x.code === norm(code)); if (!r) return { status: 404, ok: false, data: {} };
      if (['closed', 'resolved', 'rejected'].includes(r.status)) return { status: 409, ok: false, data: { error: 'closed' } };
      st.msgs.push({ id: uuid(), request_id: r.id, kind: 'submitter_reply', body: message, created_at: new Date().toISOString() }); return { status: 200, ok: true, data: { ok: true } };
    },
    async signIn(email, pw) { const u = st.users.find((x) => x.email === email && x.pw === pw); if (!u) throw new Error('bad_credentials'); st.pending = u; if (u.mfa) return { needMfa: true, factorId: 'f1' }; st.me = u; return { needMfa: false }; },
    async verifyMfa(f, code) { if (code !== '123456') throw new Error('bad_code'); st.me = st.pending; },
    async enrollMfa() { return { id: 'f1', qr: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>', secret: 'ABCDEFGH' }; },
    async confirmMfa(f, code) { if (code !== '123456') throw new Error('bad_code'); st.me.mfa = true; st.mfa = true; },
    async hasMfa() { return !!st.me.mfa; },
    async session() { return st.me ? { ...st.me } : null; },
    async hasAuthSession() { return true; },
    async setPassword(pw) { if (pw === 'weakweakweak') throw new Error('weak'); st.setpw = pw; st.me = st.users[0]; },
    async resetPassword(e) { st.reset = e; },
    async signOut() { st.me = null; st.listener = null; },
    async requests() { return st.reqs.filter((r) => !r.is_sensitive).slice().reverse().map((r) => ({ ...r, code: undefined })); },
    async requestDepts() { return st.rd; },
    async request(id) { const r = st.reqs.find((x) => x.id === id); return { request: r, depts: st.rd.filter((x) => x.request_id === id), messages: st.msgs.filter((m) => m.request_id === id), audit: st.audit.filter((a) => a.request_id === id), files: (st.files || []).filter((x) => x.request_id === id).map((x) => ({ id: x.id, mime: x.mime, size: x.size, created_at: x.created_at })) }; },
    async open(id) { const r = st.reqs.find((x) => x.id === id); if (r && !r.first_opened_at) r.first_opened_at = new Date().toISOString(); log('opened', id); },
    async forward(id, depts, note) {
      depts.forEach((d) => { let x = st.rd.find((y) => y.request_id === id && y.dept_id === d); if (!x) { x = { id: uuid(), request_id: id, dept_id: d, origin: 'admin' }; st.rd.push(x); } Object.assign(x, { status: 'forwarded', forwarded_at: new Date().toISOString(), forward_note: note }); log('forwarded', id, d); });
      st.reqs.find((x) => x.id === id).status = 'forwarded'; st.calls.push(['forward', id, depts, note]);
    },
    async update(id, patch) { Object.assign(st.reqs.find((x) => x.id === id), patch, { updated_at: new Date().toISOString() }); },
    async message(id, kind, body) { st.msgs.push({ id: uuid(), request_id: id, kind, body, created_at: new Date().toISOString() }); log('message_' + kind, id); },
    async reveal(id, reason) {
      if (!st.me.can_reveal) return { status: 403, ok: false, data: { error: 'forbidden' } };
      if (!st.settings.reveal_identity_enabled) return { status: 403, ok: false, data: { error: 'feature_frozen' } };
      if (reason.length < 10) return { status: 422, ok: false, data: { error: 'reason_required' } };
      log('reveal_identity', id); return { status: 200, ok: true, data: { ok: true, identity: st.idents[id] || {} } };
    },
    async users(b) {
      if (b.action === 'list') return { status: 200, ok: true, data: { users: st.users.map(({ pw, mfa, ...u }) => u), admins: 2 } };
      if (b.action === 'invite') { st.calls.push(['invite', b]); st.users.push({ user_id: uuid(), full_name: b.full_name, role: b.role, dept_id: b.dept_id, can_reveal: false, active: true, email: b.email, pw: 'x' }); return { status: 200, ok: true, data: { ok: true } }; }
      if (b.action === 'update') { const u = st.users.find((x) => x.user_id === b.user_id); if (b.active === false && u.role === 'system_admin' && st.users.filter((x) => x.role === 'system_admin' && x.active).length <= 1) return { status: 409, ok: false, data: { error: 'last_admin' } }; Object.keys(b).forEach((k) => { if (['active', 'can_reveal'].includes(k)) u[k] = b[k]; }); return { status: 200, ok: true, data: { ok: true } }; }
    },
    async audit() { return st.audit.map((a, i) => ({ id: i, ...a })); },
    async settings() { return Object.keys(st.settings).map((key) => ({ key, value: st.settings[key] })); },
    async setSetting(k, v) { st.settings[k] = v; },
    async inbox() { return st.rd.filter((x) => x.dept_id === st.me.dept_id && x.status !== 'targeted').map((x) => { const r = st.reqs.find((y) => y.id === x.request_id); return { id: r.id, ref: r.ref, type: r.type, category: r.category, body: r.body, priority: r.priority, dept_id: x.dept_id, dept_status: x.status, forward_note: x.forward_note, forwarded_at: x.forwarded_at, received_at: x.received_at, action_text: x.action_text, action_at: x.action_at, delivered_at: x.delivered_at, delivery_text: x.delivery_text }; }); },
    async deptReceive(id) { Object.assign(st.rd.find((x) => x.request_id === id && x.dept_id === st.me.dept_id), { status: 'received', received_at: new Date().toISOString() }); },
    async deptAction(id, t) { Object.assign(st.rd.find((x) => x.request_id === id && x.dept_id === st.me.dept_id), { status: 'action_taken', action_text: t, action_at: new Date().toISOString() }); },
    async deptDeliver(id, t) { Object.assign(st.rd.find((x) => x.request_id === id && x.dept_id === st.me.dept_id), { status: 'delivered', delivered_at: new Date().toISOString(), delivery_text: t }); },
    async notifications() { return st.notes.filter((n) => n.user_id === st.me.user_id).slice().reverse(); },
    async markRead(ids) { st.notes.forEach((n) => { if (ids.includes(n.id)) n.read_at = new Date().toISOString(); }); },
    subscribeNotifications(uid, cb) { st.listener = cb; return () => { st.listener = null; }; }
  };
})();
