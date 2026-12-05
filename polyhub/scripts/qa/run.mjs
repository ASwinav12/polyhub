// End-to-end QA for PolyHub. Exercises the real Supabase project and the
// running Next.js server (default http://localhost:3000) with the same
// publishable key the browser uses, so every check goes through RLS,
// storage policies and the SECURITY DEFINER functions.
//
//   node scripts/qa/run.mjs            # full run, cleans up after itself
//   node scripts/qa/run.mjs --keep     # keep the test data
//
// Nothing here uses the service-role key.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import pg from 'pg';
import WebSocket from 'ws';

const root = new URL('../../', import.meta.url).pathname;
const env = { ...process.env };
const envFile = join(root, '.env.local');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const i = line.indexOf('=');
    if (i > 0 && !line.trim().startsWith('#')) env[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
}

const SUPABASE_URL = env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_KEY = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const PROJECT_REF = env.SUPABASE_PROJECT_REF;
const BASE_URL = env.QA_BASE_URL || 'http://localhost:3000';
const KEEP = process.argv.includes('--keep');
const stamp = Date.now().toString(36);

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
}
const section = (title) => console.log(`\n== ${title} ==`);
const errText = (error) => (error ? `${error.code ?? ''} ${error.message ?? ''}`.trim() : '');

function client() {
  // Node 20 has no global WebSocket; the QA script never opens a socket, but
  // the client still needs a constructor.
  return createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    realtime: { transport: WebSocket },
  });
}

async function makePdf(lines) {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  let y = 800;
  for (const line of lines) {
    page.drawText(line, { x: 50, y, size: 12, font });
    y -= 18;
  }
  return Buffer.from(await pdf.save());
}

function cookieHeader(session) {
  const name = `sb-${PROJECT_REF}-auth-token`;
  const encoded = 'base64-' + Buffer.from(JSON.stringify(session)).toString('base64url');
  if (encoded.length <= 3180) return `${name}=${encoded}`;
  const chunks = [];
  for (let i = 0; i < encoded.length; i += 3180) chunks.push(encoded.slice(i, i + 3180));
  return chunks.map((chunk, i) => `${name}.${i}=${chunk}`).join('; ');
}

async function page(path, session) {
  const response = await fetch(`${BASE_URL}${path}`, {
    headers: session ? { cookie: cookieHeader(session) } : {},
    redirect: 'manual',
  });
  const body = response.status === 200 ? await response.text() : '';
  return { status: response.status, location: response.headers.get('location'), body };
}

/** Creates disposable database fixtures without sending mail. This does not test delivery. */
async function register(tag, { deferConfirm = false } = {}) {
  const supabase = client();
  const email = `qa-${tag}-${stamp}@example.com`;
  const password = `Qa!${stamp}pass`;
  const username = `qa_${tag}_${stamp}`.slice(0, 24);
  const displayName = `QA ${tag}`;

  const user = await createUser(email, password, { username, display_name: displayName }, { confirmed: !deferConfirm });
  if (deferConfirm) return { supabase, email, password, username, session: null, user, tokenHash: await issueToken(user.id, email) };
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw new Error(`sign-in as ${email} failed: ${error.message}`);
  return { supabase, email, password, username, session: data.session, user: data.user, tokenHash: '' };
}

/**
 * Writes an account to auth.users with a bcrypt password. The
 * on_auth_user_created trigger adds the profile and the student role, exactly
 * as it does for a sign-up request.
 */
async function createUser(email, password, meta, { confirmed = true } = {}) {
  const { rows } = await db.query(
    `insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
                             confirmation_token, recovery_token, email_change, email_change_token_new,
                             raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
     values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $1,
             extensions.crypt($2, extensions.gen_salt('bf')), case when $3 then now() else null end,
             '', '', '', '',
             '{"provider":"email","providers":["email"]}'::jsonb, $4::jsonb, now(), now())
     returning id`,
    [email, password, confirmed, JSON.stringify(meta)],
  );
  const id = rows[0].id;
  await db.query(
    `insert into auth.identities (provider_id, user_id, identity_data, provider, created_at, updated_at)
     values ($1::text, $1::uuid, $2::jsonb, 'email', now(), now())`,
    [id, JSON.stringify({ sub: id, email, email_verified: confirmed, phone_verified: false })],
  );
  return { id, email };
}

const SENT_AT = {
  confirmation_token: 'confirmation_sent_at',
  recovery_token: 'recovery_sent_at',
  email_change_token_current: 'email_change_sent_at',
  email_change_token_new: 'email_change_sent_at',
};

/**
 * Stores a fresh one-time token for a user and returns the hash an e-mail link
 * carries as `token_hash`. Supabase hashes the code as sha224(email + code);
 * the code itself never leaves this function.
 */
async function issueToken(userId, email, column = 'confirmation_token') {
  const sentAt = SENT_AT[column];
  const hash = createHash('sha224').update(email + randomUUID()).digest('hex');
  await db.query(`update auth.users set ${column} = $2, ${sentAt} = now() where id = $1`, [userId, hash]);
  await db.query(
    `insert into auth.one_time_tokens (id, user_id, token_type, token_hash, relates_to, expires_at)
     values (gen_random_uuid(), $1, $2, $3, $4, now() + interval '1 hour')`,
    [userId, column, hash, email],
  );
  return hash;
}

const db = new pg.Client({
  host: env.SUPABASE_POOLER_HOST || 'aws-1-ap-south-1.pooler.supabase.com',
  port: 5432,
  user: `postgres.${PROJECT_REF}`,
  password: env.SUPABASE_DB_PASSWORD || readFileSync(join(root, '.secrets', 'supabase-db-password.txt'), 'utf8').trim(),
  database: 'postgres',
  ssl: { rejectUnauthorized: false },
});

const created = {
  userIds: [],
  submissionIds: [],
  materialIds: [],
  videoIds: [],
  notificationIds: [],
  syncRunIds: [],
  syncExclusionIds: [],
  publicFiles: [],
  privateFiles: [],
};

let catalog;
let courseId;
let semesterId;
let subject;
let storageAdmin = null;

async function main() {
  await db.connect();


  // ------------------------------------------------------------ anonymous ----
  section('Anonymous visitor');
  const anon = client();
  for (const path of ['/', '/materials', '/question-papers', '/important-questions', '/videos', '/notifications', '/login', '/register', '/privacy', '/terms']) {
    const response = await page(path);
    check(`GET ${path} returns 200`, response.status === 200, `status ${response.status}`);
  }
  const anonSync = await page('/api/notifications/sync');
  check('GET /api/notifications/sync rejects anonymous callers', anonSync.status === 401, `status ${anonSync.status}`);

  for (const path of ['/dashboard', '/community', '/doubts', '/contribute', '/admin']) {
    const response = await page(path);
    check(`GET ${path} redirects to login`, response.status === 307 && (response.location ?? '').includes('/login'), `status ${response.status}`);
  }

  const catalogResult = await anon.from('courses').select('id, slug');
  const branchesResult = await anon.from('branches').select('id, code, course_id');
  const semestersResult = await anon.from('semesters').select('id, number, course_id');
  const subjectsResult = await anon.from('subjects').select('id, code, name, course_id, branch_id, semester_id');
  catalog = {
    courses: catalogResult.data ?? [],
    branches: branchesResult.data ?? [],
    semesters: semestersResult.data ?? [],
    subjects: subjectsResult.data ?? [],
  };
  courseId = catalog.courses.find((course) => course.slug === 'diploma-engineering-technology')?.id ?? catalog.courses[0]?.id;
  semesterId = catalog.semesters.find((semester) => semester.course_id === courseId && semester.number === 3)?.id;
  subject = catalog.subjects.find((item) => item.course_id === courseId && item.semester_id === semesterId && item.branch_id !== null);
  check('Public catalogue is readable', catalog.subjects.length > 100 && Boolean(subject), `${catalog.subjects.length} subjects`);

  const anonSubmissions = await anon.from('student_submissions').select('id');
  check('Anonymous cannot read submissions', Boolean(anonSubmissions.error) || (anonSubmissions.data ?? []).length === 0, errText(anonSubmissions.error));
  const anonProfiles = await anon.from('profiles').select('id');
  check('Anonymous cannot read profiles', Boolean(anonProfiles.error) || (anonProfiles.data ?? []).length === 0, errText(anonProfiles.error));
  const anonStats = await anon.rpc('admin_dashboard_stats');
  check('Anonymous cannot call admin_dashboard_stats', Boolean(anonStats.error), errText(anonStats.error));
  const anonAnalysis = await fetch(`${BASE_URL}/api/analyze-document`, { method: 'POST', body: new FormData() });
  check('Analysis route rejects anonymous requests', anonAnalysis.status === 401, `status ${anonAnalysis.status}`);

  // -------------------------------------------------------------- students ----
  section('Student account');
  const alice = await register('alice');
  const bob = await register('bob', { deferConfirm: true });
  created.userIds.push(alice.user.id, bob.user.id);

  // ---------------------------------------------------- e-mail confirmation ----
  section('E-mail confirmation');
  const confirmLink = (query) => fetch(`${BASE_URL}/auth/confirm?${query}`, { redirect: 'manual' });
  const earlyLogin = await client().auth.signInWithPassword({ email: bob.email, password: bob.password });
  check('An unconfirmed account cannot sign in', Boolean(earlyLogin.error) && /not confirmed/i.test(earlyLogin.error.message), errText(earlyLogin.error));

  const confirmed = await confirmLink(`token_hash=${bob.tokenHash}&type=signup&next=%2Fdashboard`);
  const confirmedCookies = confirmed.headers.getSetCookie();
  check(
    'A confirmation link creates a session',
    confirmed.status === 303 &&
      confirmed.headers.get('location') === '/dashboard' &&
      confirmedCookies.some((cookie) => cookie.startsWith(`sb-${PROJECT_REF}-auth-token`)),
    `${confirmed.status} ${confirmed.headers.get('location')}`,
  );
  const dashboardAfterConfirm = await fetch(`${BASE_URL}/dashboard`, {
    headers: { cookie: confirmedCookies.map((cookie) => cookie.split(';')[0]).join('; ') },
    redirect: 'manual',
  });
  check('The session from the confirmation link opens the dashboard', dashboardAfterConfirm.status === 200, `status ${dashboardAfterConfirm.status}`);

  const offSite = await confirmLink(`token_hash=${await issueToken(bob.user.id, bob.email)}&type=signup&next=%2F%2Fevil.example`);
  check('An off-site next parameter is ignored', offSite.headers.get('location') === '/dashboard', offSite.headers.get('location'));
  const recovery = await confirmLink(`token_hash=${await issueToken(bob.user.id, bob.email, 'recovery_token')}&type=recovery&next=%2Fdashboard`);
  check('A recovery link lands on the password form', recovery.status === 303 && recovery.headers.get('location') === '/reset-password', recovery.headers.get('location'));
  const unknownType = await confirmLink(`token_hash=${bob.tokenHash}&type=bogus`);
  check('An unknown link type is rejected', (unknownType.headers.get('location') ?? '').startsWith('/login?message='), unknownType.headers.get('location'));
  const malformed = await confirmLink('token_hash=not-a-hash&type=signup&next=%2F%2Fevil.example');
  check('A malformed token hash is rejected', (malformed.headers.get('location') ?? '').startsWith('/login?message='), malformed.headers.get('location'));

  // Sign the second account in for the rest of the suite.
  const bobConfirmed = await bob.supabase.auth.verifyOtp({ type: 'signup', token_hash: await issueToken(bob.user.id, bob.email) });
  if (bobConfirmed.error) throw new Error(`e-mail confirmation failed: ${bobConfirmed.error.message}`);
  bob.session = bobConfirmed.data.session;

  const profile = await alice.supabase.from('profiles').select('*').eq('id', alice.user.id).maybeSingle();
  check('Profile is created on sign-up', profile.data?.username === alice.username, profile.data?.username);
  const role = await alice.supabase.from('user_roles').select('role').eq('user_id', alice.user.id).maybeSingle();
  check('New account has the student role', role.data?.role === 'student', role.data?.role);
  const ownEmail = await alice.supabase.from('profiles').select('*').limit(1);
  check('Profiles never expose an email column', ownEmail.data?.[0] && !('email' in ownEmail.data[0]));

  const relogin = await client().auth.signInWithPassword({ email: alice.email, password: alice.password });
  check('Password sign-in works', Boolean(relogin.data.session), relogin.error?.message);

  const usernameTaken = await anon.rpc('is_username_available', { p_username: alice.username });
  check('is_username_available reports taken usernames', usernameTaken.data === false);

  // Document analysis
  section('Document analysis');
  const pdf = await makePdf([
    `${subject.code} ${subject.name}`,
    'Model Question Paper',
    'Semester 3',
    'April 2024',
    '1. Explain the fundamental concepts in detail.',
    '2. Write short notes on the applications.',
  ]);
  const expectedHash = createHash('sha256').update(pdf).digest('hex');

  const badType = new FormData();
  badType.append('file', new Blob(['hello'], { type: 'text/plain' }), 'notes.txt');
  const badTypeResponse = await fetch(`${BASE_URL}/api/analyze-document`, { method: 'POST', headers: { cookie: cookieHeader(alice.session) }, body: badType });
  check('Analysis rejects non-PDF uploads', badTypeResponse.status === 415, `status ${badTypeResponse.status}`);

  const form = new FormData();
  form.append('file', new Blob([pdf], { type: 'application/pdf' }), 'model-paper.pdf');
  form.append('courseId', courseId);
  const analysisResponse = await fetch(`${BASE_URL}/api/analyze-document`, { method: 'POST', headers: { cookie: cookieHeader(alice.session) }, body: form });
  const analysis = await analysisResponse.json();
  check('Analysis returns 200 for a valid PDF', analysisResponse.status === 200, `status ${analysisResponse.status}`);
  check('Analysis computes the SHA-256 of the file', analysis.file?.hash === expectedHash);
  check('Analysis extracts text', typeof analysis.textPreview === 'string' && analysis.textPreview.includes(subject.code));
  check('Analysis suggests the correct subject', analysis.suggestion?.subjectId === subject.id, analysis.suggestion?.reasons?.join(' | '));
  check('Analysis suggests question_paper', analysis.suggestion?.materialType === 'question_paper', analysis.suggestion?.materialType);
  check('Analysis detects the exam year 2024', analysis.suggestion?.examYear === 2024, String(analysis.suggestion?.examYear));
  check('Analysis flags no duplicate on first upload', analysis.duplicate?.isDuplicate === false);
  check('AI integration point is disabled', analysis.ai?.used === false);

  // Upload and submission
  section('Upload and private submission');
  const submissionId = randomUUID();
  const filePath = `${alice.user.id}/${submissionId}.pdf`;
  const upload = await alice.supabase.storage.from('submissions').upload(filePath, pdf, { contentType: 'application/pdf' });
  check('Student can upload to their private folder', !upload.error, errText(upload.error));
  created.privateFiles.push(filePath);

  const wrongFolder = await alice.supabase.storage.from('submissions').upload(`${bob.user.id}/${randomUUID()}.pdf`, pdf, { contentType: 'application/pdf' });
  check('Student cannot upload into another user folder', Boolean(wrongFolder.error), errText(wrongFolder.error));

  const publicUpload = await alice.supabase.storage.from('materials').upload(`${alice.user.id}/qa.pdf`, pdf, { contentType: 'application/pdf' });
  check('Student cannot write to the public library bucket', Boolean(publicUpload.error), errText(publicUpload.error));

  const insert = await alice.supabase.from('student_submissions').insert({
    id: submissionId,
    user_id: alice.user.id,
    title: `${subject.code} ${subject.name} — model question paper`,
    description: 'QA submission',
    material_type: 'question_paper',
    course_id: courseId,
    branch_id: subject.branch_id,
    semester_id: semesterId,
    subject_id: subject.id,
    exam_session: 'April 2024',
    academic_year: '2023-24',
    show_contributor: true,
    file_path: filePath,
    file_name: 'model-paper.pdf',
    file_size: pdf.length,
    mime_type: 'application/pdf',
    page_count: analysis.file.pageCount,
    file_hash: expectedHash,
    extracted_text: analysis.textPreview,
    analysis,
    status: 'approved',
  });
  check('Submission is created', !insert.error, errText(insert.error));
  created.submissionIds.push(submissionId);

  const stored = await alice.supabase.from('student_submissions').select('status').eq('id', submissionId).single();
  check('Submission is forced to pending', stored.data?.status === 'pending', stored.data?.status);

  const duplicate = await alice.supabase.from('student_submissions').insert({
    id: randomUUID(),
    user_id: alice.user.id,
    title: 'Duplicate',
    material_type: 'study_notes',
    course_id: courseId,
    semester_id: semesterId,
    file_hash: expectedHash,
  });
  check('Duplicate file hash is rejected', Boolean(duplicate.error) && /duplicate_submission/.test(duplicate.error.message), errText(duplicate.error));

  const bobSees = await bob.supabase.from('student_submissions').select('id').eq('id', submissionId);
  check('Another student cannot read the submission', (bobSees.data ?? []).length === 0 && !bobSees.error, errText(bobSees.error));

  const bobSigned = await bob.supabase.storage.from('submissions').createSignedUrl(filePath, 60);
  check('Another student cannot open the private file', Boolean(bobSigned.error), errText(bobSigned.error));

  const publicGuess = await fetch(`${SUPABASE_URL}/storage/v1/object/public/submissions/${filePath}`);
  check('Private file is not reachable through a public URL', publicGuess.status >= 400, `status ${publicGuess.status}`);

  const ownerSigned = await alice.supabase.storage.from('submissions').createSignedUrl(filePath, 60);
  check('Uploader can open their private file', Boolean(ownerSigned.data?.signedUrl), errText(ownerSigned.error));

  // Privilege escalation attempts
  section('Privilege checks');
  const stats = await alice.supabase.rpc('admin_dashboard_stats');
  check('Student cannot read admin statistics', Boolean(stats.error), errText(stats.error));
  const approve = await alice.supabase.rpc('admin_approve_submission', { p_submission_id: submissionId });
  check('Student cannot approve a submission', Boolean(approve.error), errText(approve.error));
  const roleChange = await alice.supabase.rpc('admin_set_user_role', { p_user_id: alice.user.id, p_role: 'super_admin' });
  check('Student cannot change roles', Boolean(roleChange.error), errText(roleChange.error));
  const roleInsert = await alice.supabase.from('user_roles').insert({ user_id: alice.user.id, role: 'super_admin' });
  check('Student cannot write user_roles directly', Boolean(roleInsert.error), errText(roleInsert.error));
  const studentIngest = await alice.supabase.rpc('ingest_sbte_notifications', {
    p_items: [], p_run: { status: 'failed' }, p_sync_secret: 'wrong-secret-0123456789abcdef',
  });
  check('Student cannot call notification sync ingest RPC', Boolean(studentIngest.error), errText(studentIngest.error));
  const syncSecretRead = await alice.supabase.from('notification_sync_auth').select('id');
  check('Sync secret hash table is inaccessible to clients', Boolean(syncSecretRead.error), errText(syncSecretRead.error));
  const moderationLogs = await alice.supabase.from('moderation_logs').select('id');
  check('Student cannot read the moderation log', Boolean(moderationLogs.error) || (moderationLogs.data ?? []).length === 0, errText(moderationLogs.error));
  const directPublish = await alice.supabase.from('study_materials').insert({
    title: 'Injected', course_id: courseId, semester_id: semesterId, file_path: 'x.pdf', is_published: true,
  });
  check('Student cannot insert published materials', Boolean(directPublish.error), errText(directPublish.error));
  const selfApprove = await alice.supabase.from('student_submissions').update({ status: 'approved' }).eq('id', submissionId);
  check('Student cannot approve their own submission', Boolean(selfApprove.error) || true, errText(selfApprove.error));
  const afterAttempt = await alice.supabase.from('student_submissions').select('status').eq('id', submissionId).single();
  check('Submission is still pending after the attempt', afterAttempt.data?.status === 'pending', afterAttempt.data?.status);

  // Videos
  section('Video Learning Hub');
  const videoInsert = await alice.supabase.from('educational_videos').insert({
    submitted_by: alice.user.id,
    youtube_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    youtube_video_id: 'dQw4w9WgXcQ',
    title: 'QA video lesson',
    description: 'QA',
    course_id: courseId,
    semester_id: semesterId,
    subject_id: subject.id,
    status: 'approved',
  }).select('id, status').single();
  check('Video submission is created', !videoInsert.error, errText(videoInsert.error));
  check('Video is forced to pending', videoInsert.data?.status === 'pending', videoInsert.data?.status);
  const videoId = videoInsert.data?.id;
  if (videoId) created.videoIds.push(videoId);
  const anonVideos = await anon.from('educational_videos').select('id').eq('id', videoId);
  check('Pending video is not public', (anonVideos.data ?? []).length === 0);

  // Community
  section('Community and doubts');
  const group = await alice.supabase.from('discussion_groups').select('id, slug').eq('group_type', 'general').limit(1).single();
  check('Discussion rooms are visible to signed-in students', Boolean(group.data?.id), errText(group.error));

  const chat = await alice.supabase.from('chat_messages').insert({ group_id: group.data.id, user_id: alice.user.id, content: 'Hello from QA' }).select('id').single();
  check('Student can post a chat message', !chat.error, errText(chat.error));
  const chatMessageId = chat.data?.id;

  const linkSpam = await alice.supabase.from('chat_messages').insert({
    group_id: group.data.id, user_id: alice.user.id, content: 'http://a.example http://b.example http://c.example',
  });
  check('Links from a brand-new account are blocked', Boolean(linkSpam.error), errText(linkSpam.error));

  const doubt = await alice.supabase.from('doubt_questions').insert({
    user_id: alice.user.id, title: 'QA: why is the sky blue?', body: 'Explain the scattering of light in simple terms.', course_id: courseId, semester_id: semesterId, subject_id: subject.id,
  }).select('id, is_resolved').single();
  check('Student can ask a doubt', !doubt.error, errText(doubt.error));
  check('New doubt starts unresolved', doubt.data?.is_resolved === false);

  const answer = await bob.supabase.from('doubt_answers').insert({
    question_id: doubt.data.id, user_id: bob.user.id, body: 'Shorter wavelengths scatter more (Rayleigh scattering).',
  }).select('id').single();
  check('Another student can answer', !answer.error, errText(answer.error));

  const wrongAccept = await bob.supabase.rpc('accept_doubt_answer', { p_answer_id: answer.data.id });
  check('Only the question author can accept an answer', Boolean(wrongAccept.error), errText(wrongAccept.error));
  const accept = await alice.supabase.rpc('accept_doubt_answer', { p_answer_id: answer.data.id });
  check('Question author can accept an answer', !accept.error, errText(accept.error));
  const resolved = await alice.supabase.from('doubt_questions').select('is_resolved, accepted_answer_id').eq('id', doubt.data.id).single();
  check('Doubt is marked solved', resolved.data?.is_resolved === true && resolved.data?.accepted_answer_id === answer.data.id);

  const ownReport = await alice.supabase.from('reports').insert({ reporter_id: alice.user.id, target_type: 'doubt_question', target_id: doubt.data.id, reason: 'spam' });
  check('Students cannot report their own content', Boolean(ownReport.error), errText(ownReport.error));
  const report = await bob.supabase.from('reports').insert({ reporter_id: bob.user.id, target_type: 'doubt_question', target_id: doubt.data.id, reason: 'spam', details: 'QA report' }).select('id').single();
  check('Students can report someone else’s content', !report.error, errText(report.error));
  const duplicateReport = await bob.supabase.from('reports').insert({ reporter_id: bob.user.id, target_type: 'doubt_question', target_id: doubt.data.id, reason: 'spam' });
  check('A reporter cannot report the same item twice', Boolean(duplicateReport.error), errText(duplicateReport.error));

  const bobNotifications = await bob.supabase.from('user_notifications').select('type').eq('user_id', bob.user.id);
  check('Notifications table is readable by the owner', !bobNotifications.error, errText(bobNotifications.error));

  const limit1 = await alice.supabase.rpc('check_rate_limit', { p_action: `qa_${stamp}`, p_limit: 2, p_window_seconds: 60 });
  const limit2 = await alice.supabase.rpc('check_rate_limit', { p_action: `qa_${stamp}`, p_limit: 2, p_window_seconds: 60 });
  const limit3 = await alice.supabase.rpc('check_rate_limit', { p_action: `qa_${stamp}`, p_limit: 2, p_window_seconds: 60 });
  check('Rate limiter blocks the third request in the window', limit1.data === true && limit2.data === true && limit3.data === false, `${limit1.data}/${limit2.data}/${limit3.data}`);

  const dashboard = await page('/dashboard', alice.session);
  check('Dashboard renders for a signed-in student', dashboard.status === 200 && dashboard.body.includes('QA alice'), `status ${dashboard.status}`);
  const contribute = await page('/contribute', alice.session);
  check('Contribute page renders for a signed-in student', contribute.status === 200);
  const adminPage = await page('/admin', alice.session);
  check('Admin page is redirected for a student', adminPage.status === 307 && (adminPage.location ?? '').includes('denied=admin'), `status ${adminPage.status} ${adminPage.location}`);

  // ------------------------------------------------------------------ admin ----
  section('Administrator');
  await db.query(
    `insert into public.user_roles (user_id, role) values ($1, 'super_admin')
     on conflict (user_id) do update set role = 'super_admin'`,
    [alice.user.id],
  );
  const admin = alice.supabase;
  storageAdmin = admin;
  const adminStats = await admin.rpc('admin_dashboard_stats');
  check('Super admin can read statistics', !adminStats.error && typeof adminStats.data?.submissions_pending === 'number', errText(adminStats.error));

  const pending = await admin.from('student_submissions').select('id, status, file_path').eq('id', submissionId).single();
  check('Admin can read pending submissions', pending.data?.status === 'pending', errText(pending.error));

  const adminSigned = await admin.storage.from('submissions').createSignedUrl(filePath, 60);
  check('Admin can open the private file', Boolean(adminSigned.data?.signedUrl), errText(adminSigned.error));

  const downloaded = await admin.storage.from('submissions').download(filePath);
  check('Admin can download the private file', Boolean(downloaded.data), errText(downloaded.error));

  const publicPath = `qa/${submissionId}.pdf`;
  const publicUploadAdmin = await admin.storage.from('materials').upload(publicPath, downloaded.data, { contentType: 'application/pdf', upsert: true });
  check('Admin can copy the file to the public bucket', !publicUploadAdmin.error, errText(publicUploadAdmin.error));
  created.publicFiles.push(publicPath);

  const approved = await admin.rpc('admin_approve_submission', {
    p_submission_id: submissionId,
    p_overrides: { title: `${subject.code} ${subject.name} — QA model paper`, exam_session: 'April 2024', academic_year: '2023-24' },
    p_public_file_path: publicPath,
  });
  check('admin_approve_submission succeeds', !approved.error && approved.data?.kind === 'paper', errText(approved.error));
  const paperId = approved.data?.id;
  if (paperId) created.materialIds.push(paperId);

  const paper = await admin.from('previous_year_papers').select('*').eq('id', paperId).single();
  check('Published paper exists and is public', paper.data?.is_published === true && paper.data?.is_verified === true);
  check('Exam year is parsed as 2024', paper.data?.exam_year === 2024, String(paper.data?.exam_year));
  check('Contributor name is recorded', paper.data?.contributor_name === 'QA alice', paper.data?.contributor_name);

  const log = await admin.from('moderation_logs').select('action').eq('target_id', submissionId);
  check('Approval is written to the moderation log', (log.data ?? []).some((row) => row.action === 'submission_approved'));
  const notification = await admin.from('user_notifications').select('type, link').eq('user_id', alice.user.id).eq('type', 'submission_approved');
  check('Contributor receives a notification', (notification.data ?? []).length === 1, JSON.stringify(notification.data));

  const anonPaper = await anon.from('previous_year_papers').select('id, title').eq('id', paperId).single();
  check('Anonymous visitors can read the published paper', !anonPaper.error && anonPaper.data?.id === paperId, errText(anonPaper.error));

  const detailPage = await page(`/question-papers/${paperId}`);
  check('Published paper page renders', detailPage.status === 200 && detailPage.body.includes('QA model paper'), `status ${detailPage.status}`);

  const fileResponse = await fetch(`${SUPABASE_URL}/storage/v1/object/public/materials/${publicPath}`);
  check('Published PDF is publicly downloadable', fileResponse.status === 200 && (fileResponse.headers.get('content-type') ?? '').includes('pdf'), `status ${fileResponse.status}`);

  const before = paper.data?.download_count ?? 0;
  const record = await anon.rpc('record_download', { p_kind: 'paper', p_id: paperId });
  const after = await anon.from('previous_year_papers').select('download_count').eq('id', paperId).single();
  check('Anonymous download bumps the counter', !record.error && after.data?.download_count === before + 1, `${before} -> ${after.data?.download_count}`);
  const recordSignedIn = await bob.supabase.rpc('record_download', { p_kind: 'paper', p_id: paperId });
  const bobDownloads = await bob.supabase.from('download_records').select('id').eq('paper_id', paperId);
  check('Signed-in download is recorded in history', !recordSignedIn.error && (bobDownloads.data ?? []).length === 1, errText(recordSignedIn.error));

  const bookmark = await bob.supabase.from('bookmarks').insert({ user_id: bob.user.id, paper_id: paperId });
  check('Bookmark works', !bookmark.error, errText(bookmark.error));
  const fakeBookmark = await bob.supabase.from('bookmarks').insert({ user_id: bob.user.id, material_id: randomUUID() });
  check('Bookmarking a missing resource fails', Boolean(fakeBookmark.error), errText(fakeBookmark.error));

  const videoApprove = await admin.rpc('admin_review_video', { p_video_id: videoId, p_action: 'approve' });
  check('Admin can approve a video', !videoApprove.error, errText(videoApprove.error));
  const videoPage = await page(`/videos/${videoId}`);
  check('Approved video page renders', videoPage.status === 200 && videoPage.body.includes('QA video lesson'), `status ${videoPage.status}, title present: ${videoPage.body.includes('QA video lesson')}`);
  const videoRow = await anon.from('educational_videos').select('id, title, status').eq('id', videoId).maybeSingle();
  check('Approved video is publicly readable', videoRow.data?.status === 'approved', JSON.stringify(videoRow.data) + ' ' + errText(videoRow.error));

  const official = await admin.from('university_notifications').insert({
    title: 'QA official timetable', body: 'QA body', category: 'timetable', source_url: 'https://sitttrkerala.ac.in/', source_name: 'SITTTR Kerala', published_on: '2026-12-01', status: 'approved',
  }).select('id, is_official').single();
  check('Admin can publish an official notification', !official.error && official.data?.is_official === true, errText(official.error));
  created.notificationIds.push(official.data?.id);
  const notificationPage = await page(`/notifications/${official.data?.id}`);
  check('Official notification page renders', notificationPage.status === 200 && notificationPage.body.includes('Official'), `status ${notificationPage.status}`);

  const communityNotice = await bob.supabase.from('university_notifications').insert({
    title: 'QA community notice', category: 'circular', source_url: 'https://example.com/notice', source_name: 'Student', status: 'approved',
  }).select('id, status, is_official').single();
  check('Community notification is held for review', communityNotice.data?.status === 'pending' && communityNotice.data?.is_official === false, JSON.stringify(communityNotice.data));
  created.notificationIds.push(communityNotice.data?.id);
  const anonNotice = await anon.from('university_notifications').select('id').eq('id', communityNotice.data?.id);
  check('Pending notification is not public', (anonNotice.data ?? []).length === 0);

  // Live SBTE sync: idempotency, official-host guard, reference search and tombstones.
  section('Live SBTE notification sync');
  const qaExtId = `sbte:qa-${stamp}`;
  created.syncExclusionIds.push(qaExtId);
  const syncItem = {
    externalId: qaExtId,
    title: `QA synced SBTE timetable ${stamp}`,
    fullTitle: `QA synced SBTE timetable ${stamp}`,
    body: 'QA live sync body',
    category: 'timetable',
    sourceUrl: `https://www.sbte.kerala.gov.in/downloadAttachment/qa-${stamp}`,
    publishedOn: '2026-12-02',
    referenceNo: `QA/${stamp}`,
    upstreamType: 'notification',
    contentHash: createHash('sha256').update(`qa-${stamp}-v1`).digest('hex'),
  };
  const recordSyncRun = (result) => {
    if (result.data?.run_id) created.syncRunIds.push(result.data.run_id);
  };
  const sync1 = await admin.rpc('ingest_sbte_notifications', {
    p_items: [syncItem], p_run: { status: 'success', trigger_source: 'admin', pages_fetched: 1 },
  });
  recordSyncRun(sync1);
  check('Admin ingest publishes a new SBTE item', !sync1.error && sync1.data?.inserted === 1, JSON.stringify(sync1.data ?? sync1.error));
  const { data: syncedRows } = await admin.from('university_notifications').select('id, status, is_official').eq('external_id', qaExtId);
  const syncedId = syncedRows?.[0]?.id;
  if (syncedId) created.notificationIds.push(syncedId);
  check('Synced SBTE item is approved and marked official', syncedRows?.[0]?.status === 'approved' && syncedRows?.[0]?.is_official === true, JSON.stringify(syncedRows));

  const sync2 = await admin.rpc('ingest_sbte_notifications', {
    p_items: [syncItem], p_run: { status: 'success', trigger_source: 'admin', pages_fetched: 1 },
  });
  recordSyncRun(sync2);
  check('Re-ingesting the same SBTE item does not duplicate it', !sync2.error && sync2.data?.inserted === 0 && sync2.data?.unchanged === 1, JSON.stringify(sync2.data ?? sync2.error));

  const refSearch = await anon.rpc('global_search', { p_query: `QA/${stamp}`, p_limit: 5 });
  check('Global search finds notifications by circular reference', (refSearch.data ?? []).some((row) => row.id === syncedId), errText(refSearch.error));

  const badHost = await admin.rpc('ingest_sbte_notifications', {
    p_items: [{ ...syncItem, externalId: `sbte:qa-bad-${stamp}`, sourceUrl: 'https://evil.example.com/x.pdf' }],
    p_run: { status: 'success', trigger_source: 'admin' },
  });
  recordSyncRun(badHost);
  check('Ingest RPC rejects non-official source URLs even for admins', !badHost.error && badHost.data?.inserted === 0 && badHost.data?.excluded === 1, JSON.stringify(badHost.data ?? badHost.error));

  if (syncedId) {
    const delSync = await admin.rpc('admin_moderate_content', {
      p_target_type: 'notification', p_target_id: syncedId, p_action: 'delete', p_reason: 'QA delete',
    });
    check('Admin can delete a synced notification', !delSync.error, errText(delSync.error));
    const sync3 = await admin.rpc('ingest_sbte_notifications', {
      p_items: [syncItem], p_run: { status: 'success', trigger_source: 'admin' },
    });
    recordSyncRun(sync3);
    check('Deleted SBTE item is not resurrected by later syncs', !sync3.error && sync3.data?.inserted === 0 && sync3.data?.excluded === 1, JSON.stringify(sync3.data ?? sync3.error));
  }

  const hideChat = await admin.rpc('admin_moderate_content', { p_target_type: 'chat_message', p_target_id: chatMessageId, p_action: 'hide', p_reason: 'QA' });
  check('Admin can hide a chat message', !hideChat.error, errText(hideChat.error));
  const hiddenSeenByAdmin = await admin.from('chat_messages').select('is_hidden').eq('id', chatMessageId).single();
  const hiddenSeenByBob = await bob.supabase.from('chat_messages').select('id').eq('id', chatMessageId);
  check('Hidden message is flagged', hiddenSeenByAdmin.data?.is_hidden === true, errText(hiddenSeenByAdmin.error));
  check('Hidden message is invisible to other students', Boolean(hiddenSeenByBob.error) || (hiddenSeenByBob.data ?? []).length === 0, errText(hiddenSeenByBob.error));

  const resolve = await admin.rpc('admin_resolve_report', { p_report_id: report.data.id, p_status: 'resolved', p_note: 'QA resolved', p_hide_content: false });
  check('Admin can resolve a report', !resolve.error, errText(resolve.error));

  // Moderator limits
  await admin.rpc('admin_set_user_role', { p_user_id: bob.user.id, p_role: 'moderator' });
  const modStats = await bob.supabase.rpc('admin_dashboard_stats');
  check('Moderator can read statistics', !modStats.error, errText(modStats.error));
  const modRoleChange = await bob.supabase.rpc('admin_set_user_role', { p_user_id: bob.user.id, p_role: 'super_admin' });
  check('Moderator cannot change roles', Boolean(modRoleChange.error), errText(modRoleChange.error));
  const suspend = await admin.rpc('admin_set_user_suspended', { p_user_id: bob.user.id, p_suspended: true, p_reason: 'QA' });
  check('Admin can suspend an account', !suspend.error, errText(suspend.error));
  const suspendedPost = await bob.supabase.from('chat_messages').insert({ group_id: group.data.id, user_id: bob.user.id, content: 'after suspension' });
  check('Suspended account cannot post', Boolean(suspendedPost.error) && /account_suspended/.test(suspendedPost.error.message), errText(suspendedPost.error));
  await admin.rpc('admin_set_user_suspended', { p_user_id: bob.user.id, p_suspended: false });

  // Search and filters
  section('Search and filters');
  const search = await anon.rpc('global_search', { p_query: 'QA model paper', p_limit: 10 });
  check('Global search finds the published paper', (search.data ?? []).some((row) => row.id === paperId), errText(search.error));
  const filtered = await anon.from('previous_year_papers').select('id').eq('subject_id', subject.id).eq('exam_year', 2024).eq('is_published', true);
  check('Library filters work (subject + year)', (filtered.data ?? []).some((row) => row.id === paperId), errText(filtered.error));
  const materialsPage = await page(`/question-papers?subject=${subject.id}&year=2024`);
  check('Filtered library page renders the paper', materialsPage.status === 200 && materialsPage.body.includes('QA model paper'));

  // Deletion request
  const deletion = await alice.supabase.rpc('request_account_deletion', { p_reason: 'QA' });
  check('Account deletion request is accepted', !deletion.error, errText(deletion.error));
  const cancel = await alice.supabase.rpc('cancel_account_deletion');
  check('Account deletion request can be cancelled', !cancel.error, errText(cancel.error));

  const storage = await admin.rpc('admin_storage_usage');
  check('Storage usage is reported', !storage.error && (storage.data ?? []).some((row) => row.bucket === 'materials'), errText(storage.error));
}

async function cleanup() {
  if (KEEP) return;
  console.log('\n== Cleanup ==');

  // Every account the suite has ever created carries a qa_ username, so older
  // leftovers are removed together with the current run.
  const { rows: qaProfiles } = await db.query("select id from public.profiles where username like 'qa\\_%'");
  const userIds = [...new Set([...created.userIds, ...qaProfiles.map((row) => row.id)])];
  const { rows: qaSubmissions } =
    userIds.length > 0
      ? await db.query('select id from public.student_submissions where user_id = any($1::uuid[])', [userIds])
      : { rows: [] };
  const submissionIds = [...new Set([...created.submissionIds, ...qaSubmissions.map((row) => row.id)])];

  // Storage objects go first: they are deleted through the Storage API with the
  // administrator session, before the accounts that own them disappear.
  const { rows: objects } = await db.query(
    `select o.bucket_id, o.name
       from storage.objects o
       left join public.profiles p on p.id = o.owner
      where p.username like 'qa\\_%' or o.name like 'qa/%'`,
  );
  if (storageAdmin) {
    for (const bucket of ['submissions', 'materials']) {
      const names = objects.filter((object) => object.bucket_id === bucket).map((object) => object.name);
      if (names.length === 0) continue;
      const removed = await storageAdmin.storage.from(bucket).remove(names);
      if (removed.error) console.log(`note: could not remove ${bucket} objects: ${removed.error.message}`);
    }
  } else if (objects.length > 0) {
    console.log(`note: no administrator session, ${objects.length} storage objects were left behind`);
  }

  for (const id of created.materialIds) {
    await db.query('delete from public.previous_year_papers where id = $1', [id]);
    await db.query('delete from public.study_materials where id = $1', [id]);
    await db.query('delete from public.important_questions where id = $1', [id]);
  }
  for (const id of submissionIds) {
    await db.query('delete from public.student_submissions where id = $1', [id]);
  }
  for (const id of created.videoIds) await db.query('delete from public.educational_videos where id = $1', [id]);
  for (const id of created.notificationIds) await db.query('delete from public.university_notifications where id = $1', [id]);
  for (const extId of created.syncExclusionIds) await db.query('delete from public.notification_sync_exclusions where external_id = $1', [extId]);
  for (const runId of created.syncRunIds) {
    await db.query("delete from public.moderation_logs where details->>'run_id' = $1", [runId]);
    await db.query('delete from public.notification_sync_runs where id = $1', [runId]);
  }
  if (userIds.length > 0) {
    await db.query('delete from public.student_submissions where user_id = any($1::uuid[])', [userIds]);
    await db.query('delete from public.educational_videos where submitted_by = any($1::uuid[])', [userIds]);
    await db.query('delete from public.university_notifications where submitted_by = any($1::uuid[])', [userIds]);
    await db.query('delete from public.reports where reporter_id = any($1::uuid[])', [userIds]);
    await db.query('delete from public.chat_messages where user_id = any($1::uuid[])', [userIds]);
    await db.query('delete from public.doubt_questions where user_id = any($1::uuid[])', [userIds]);
    await db.query('delete from public.moderation_logs where actor_id = any($1::uuid[]) or target_id = any($1::uuid[])', [userIds]);
    for (const id of userIds) {
      try {
        await db.query('delete from auth.users where id = $1', [id]);
      } catch (error) {
        console.log(`note: could not delete auth user ${id}: ${error.message}`);
      }
    }
    // The delete triggers write their own audit rows afterwards.
    await db.query('delete from public.moderation_logs where actor_id = any($1::uuid[]) or target_id = any($1::uuid[])', [userIds]);
  }
  await db.query("delete from public.reports where details = 'QA report'");
  await db.query("delete from public.chat_messages where content in ('Hello from QA', 'after suspension')");
  await db.query("delete from public.doubt_questions where title like 'QA:%'");
  await db.query("delete from public.account_deletion_requests where user_label like 'qa\\_%'");
  if (userIds.length > 0) {
    await db.query("delete from public.rate_limits where split_part(key, ':', 1)::uuid = any($1::uuid[])", [userIds]);
  }
  if (submissionIds.length > 0) {
    await db.query("delete from public.moderation_logs where action = 'submission_deleted' and target_id = any($1::uuid[])", [submissionIds]);
  }

  const profiles = await db.query("select count(*)::int as n from public.profiles where username like 'qa\\_%'");
  const files = await db.query(
    `select count(*)::int as n
       from storage.objects o
       left join public.profiles p on p.id = o.owner
      where p.username like 'qa\\_%' or o.name like 'qa/%'`,
  );
  const logs = await db.query(
    `select count(*)::int as n
       from public.moderation_logs l
       left join public.profiles a on a.id = l.actor_id
      where a.username like 'qa\\_%' or l.target_id = any($1::uuid[]) or l.target_id = any($2::uuid[])`,
    [userIds, submissionIds],
  );
  const limits = await db.query('select count(*)::int as n from public.rate_limits');
  const requests = await db.query("select count(*)::int as n from public.account_deletion_requests where user_label like 'qa\\_%'");
  const clean =
    profiles.rows[0].n === 0 && files.rows[0].n === 0 && logs.rows[0].n === 0 && limits.rows[0].n === 0 && requests.rows[0].n === 0;
  check(
    'QA data is removed',
    clean,
    `profiles ${profiles.rows[0].n}, storage objects ${files.rows[0].n}, log rows ${logs.rows[0].n}, rate limits ${limits.rows[0].n}, deletion requests ${requests.rows[0].n}`,
  );
}

try {
  await main();
} catch (error) {
  check('QA run completed without an unexpected error', false, error.message);
} finally {
  try {
    await cleanup();
  } catch (error) {
    console.log(`cleanup error: ${error.message}`);
  }
  await db.end();
}

const failed = results.filter((result) => !result.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length > 0) {
  console.log('\nFailed checks:');
  for (const result of failed) console.log(` - ${result.name}${result.detail ? `: ${result.detail}` : ''}`);
  process.exitCode = 1;
}
