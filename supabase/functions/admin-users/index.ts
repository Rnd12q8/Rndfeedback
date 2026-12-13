import { handleUsers } from '../_shared/handlers.ts';
import { serviceClient, userOf, profileOf, auditOf, env, origin } from '../_shared/wire.ts';

const db = serviceClient();
Deno.serve((req: Request) => handleUsers(req, {
  origin: origin(), getUser: userOf(db), getProfile: profileOf(db), audit: auditOf(db) as never,
  listProfiles: async () => {
    const { data: profs } = await db.from('profiles').select('user_id, full_name, role, dept_id, can_reveal, active').order('created_at');
    const { data: u } = await db.auth.admin.listUsers({ perPage: 1000 });
    const mail = new Map((u?.users ?? []).map((x) => [x.id, x.email ?? null]));
    return (profs ?? []).map((p) => ({ ...p, email: mail.get(p.user_id) ?? null }));
  },
  invite: async (email) => {
    const { data, error } = await db.auth.admin.inviteUserByEmail(email, { redirectTo: env('APP_URL') });
    return error || !data.user ? null : { id: data.user.id };
  },
  insertProfile: async (p) => !(await db.from('profiles').insert(p)).error,
  updateProfile: async (uid, patch) => !(await db.from('profiles').update(patch).eq('user_id', uid)).error,
  countActiveAdmins: async () => (await db.from('profiles').select('user_id', { count: 'exact', head: true }).eq('role', 'system_admin').eq('active', true)).count ?? 0,
}));
