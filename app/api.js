// طبقة الاتصال بالخادم. app.js لا يعرف Supabase مباشرة، فيمكن استبدالها بنسخة وهمية للاختبار
// (window.APP_API) قبل تحميل هذا الملف.
(function () {
  if (window.APP_API) return;
  const C = window.APP_CONFIG || {};
  if (!C.SUPABASE_URL || !C.SUPABASE_ANON_KEY) { window.APP_API = null; return; }
  // رابط الدعوة/الاستعادة يحمل الرمز في الجزء بعد # ويمحوه supabase-js عند الإقلاع، فنحفظ نوعه أولاً
  const h0 = location.hash || '';
  window.__authFlow = /type=(invite|recovery)/.test(h0) ? 'setpw' : (/error_code=/.test(h0) ? 'expired' : null);
  const sb = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, storage: window.sessionStorage }   // الجلسة تنتهي بإغلاق التبويب
  });
  const fn = async (name, body, auth) => {
    const headers = { 'content-type': 'application/json', apikey: C.SUPABASE_ANON_KEY };
    if (auth) { const { data } = await sb.auth.getSession(); headers.authorization = 'Bearer ' + (data.session ? data.session.access_token : ''); }
    else headers.authorization = 'Bearer ' + C.SUPABASE_ANON_KEY;
    const r = await fetch(C.SUPABASE_URL + '/functions/v1/' + name, { method: 'POST', headers, body: JSON.stringify(body) });
    let j = null; try { j = await r.json(); } catch (_) {}
    return { status: r.status, ok: r.ok, data: j || {} };
  };
  const unwrap = ({ data, error }) => { if (error) { const e = new Error(error.message); e.code = error.code; throw e; } return data; };
  const rpc = (n, a) => sb.rpc(n, a).then(unwrap);

  window.APP_API = {
    // ---- عام ----
    async depts() { return unwrap(await sb.from('departments').select('id,name').order('sort')); },
    submit: (payload) => fn('submit', payload),
    track: (code) => fn('track', { code }),
    trackReply: (code, message) => fn('track', { code, message }),
    rate: (code, rating, comment) => fn('track', { code, rating, comment }),
    attach: (code, data, mime) => fn('attach', { code, data, mime }),

    // ---- حسابات ----
    async signIn(email, password) {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw new Error('bad_credentials');
      const { data } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
      if (data && data.nextLevel === 'aal2' && data.currentLevel !== 'aal2') {
        const f = await sb.auth.mfa.listFactors();
        const totp = f.data && f.data.totp && f.data.totp[0];
        if (totp) return { needMfa: true, factorId: totp.id };
      }
      return { needMfa: false };
    },
    async verifyMfa(factorId, code) {
      const ch = await sb.auth.mfa.challenge({ factorId }); if (ch.error) throw new Error('mfa_failed');
      const v = await sb.auth.mfa.verify({ factorId, challengeId: ch.data.id, code });
      if (v.error) throw new Error('bad_code');
    },
    async enrollMfa() { const r = await sb.auth.mfa.enroll({ factorType: 'totp' }); if (r.error) throw new Error('enroll_failed'); return { id: r.data.id, qr: r.data.totp.qr_code, secret: r.data.totp.secret }; },
    async confirmMfa(factorId, code) { const ch = await sb.auth.mfa.challenge({ factorId }); if (ch.error) throw new Error('mfa_failed'); const v = await sb.auth.mfa.verify({ factorId, challengeId: ch.data.id, code }); if (v.error) throw new Error('bad_code'); },
    async hasMfa() { const f = await sb.auth.mfa.listFactors(); return !!(f.data && f.data.totp && f.data.totp.length); },
    async session() {
      const { data } = await sb.auth.getSession(); if (!data.session) return null;
      const a = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
      if (a.data && a.data.nextLevel === 'aal2' && a.data.currentLevel !== 'aal2') return null;   // بانتظار رمز التحقق
      const uid = data.session.user.id;
      const p = unwrap(await sb.from('profiles').select('user_id,full_name,role,dept_id,can_reveal,active').eq('user_id', uid).maybeSingle());
      if (!p || !p.active) { await sb.auth.signOut(); return null; }
      return { ...p, email: data.session.user.email };
    },
    signOut: () => sb.auth.signOut(),
    async hasAuthSession() { const { data } = await sb.auth.getSession(); return !!data.session; },
    async setPassword(pw) { const { error } = await sb.auth.updateUser({ password: pw }); if (error) { const e = new Error(/weak|short|least|characters/i.test(error.message) ? 'weak' : 'failed'); throw e; } },
    async resetPassword(email) { await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname }); },

    // ---- المسؤول ----
    async requests() { return unwrap(await sb.from('requests').select('id,ref,type,category,is_sensitive,scope,status,priority,submitter_kind,identity_disclosed,first_opened_at,created_at,resolved_at,body').order('created_at', { ascending: false }).limit(500)); },
    async requestDepts() { return unwrap(await sb.from('request_depts').select('*')); },
    async request(id) {
      const [r, d, m, a, fl] = await Promise.all([
        sb.from('requests').select('id,ref,type,category,is_sensitive,scope,body,submitter_kind,identity_disclosed,status,priority,assigned_to,admin_note,first_opened_at,created_at,updated_at').eq('id', id).maybeSingle().then(unwrap),
        sb.from('request_depts').select('*').eq('request_id', id).then(unwrap),
        sb.from('request_messages').select('id,kind,body,created_at').eq('request_id', id).order('created_at').then(unwrap),
        sb.from('audit_log').select('at,actor_name,action,dept_id,details').eq('request_id', id).order('at', { ascending: false }).limit(50).then(unwrap),
        sb.from('request_files').select('id,mime,size,created_at').eq('request_id', id).order('created_at').then(unwrap)
      ]);
      return { request: r, depts: d, messages: m, audit: a, files: fl };
    },
    async files(id) { return unwrap(await sb.from('request_files').select('id,mime,size,created_at').eq('request_id', id).order('created_at')); },
    fileUrl: (file_id) => fn('file-url', { file_id }, true),
    async feedback() { return unwrap(await sb.from('request_feedback').select('request_id,rating,created_at')); },
    open: (id) => rpc('open_request', { p_request: id }),
    forward: (id, depts, note) => rpc('forward_request', { p_request: id, p_depts: depts, p_note: note || null }),
    async update(id, patch) { return unwrap(await sb.from('requests').update(patch).eq('id', id)); },
    message: (id, kind, body) => rpc('add_message', { p_request: id, p_kind: kind, p_body: body }),
    reveal: (request_id, reason) => fn('reveal', { request_id, reason }, true),
    users: (body) => fn('admin-users', body, true),
    async audit() { return unwrap(await sb.from('audit_log').select('id,at,actor_name,action,request_id,dept_id,details').order('id', { ascending: false }).limit(200)); },
    async settings() { return unwrap(await sb.from('settings').select('key,value')); },
    async setSetting(key, value) { return unwrap(await sb.from('settings').update({ value }).eq('key', key)); },

    // ---- ممثل الإدارة ----
    async inbox() { return unwrap(await sb.from('dept_inbox').select('*').order('forwarded_at', { ascending: false })); },
    deptReceive: (id) => rpc('dept_receive', { p_request: id }),
    deptAction: (id, text) => rpc('dept_action', { p_request: id, p_text: text }),
    deptDeliver: (id, text) => rpc('dept_deliver', { p_request: id, p_text: text || null }),

    // ---- الإشعارات ----
    async notifications() { return unwrap(await sb.from('notifications').select('id,kind,request_id,title,urgent,created_at,read_at').order('created_at', { ascending: false }).limit(30)); },
    async markRead(ids) { if (!ids.length) return; return unwrap(await sb.from('notifications').update({ read_at: new Date().toISOString() }).in('id', ids)); },
    subscribeNotifications(uid, cb) {
      const ch = sb.channel('notif-' + uid).on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: 'user_id=eq.' + uid }, (m) => cb(m.new)).subscribe();
      return () => sb.removeChannel(ch);
    }
  };
})();
