import test from 'node:test';
import assert from 'node:assert/strict';
import {
  filterStudentsByAccess,
  filterTeamsByAccess,
  hashPassword,
  sortTeamsDescending,
  timingSafeStringEqual,
  verifyPassword,
} from './auth';
import { sanitizeCompetitionQuery } from './roadmapEngine';
import { applyEditProposal } from './assistantEngine';
import { buildManualTeamRecord } from './teamBuilder';
import { generateDocumentPdfBuffer } from './pdfGenerator';
import { buildSeedStore } from './seedData';
import { DEMO_DATASET_ID, type EditProposal, type TeamRecord } from '../src/types';

test('hashPassword and verifyPassword securely hash and check passwords using scrypt', () => {
  const secret = 'test-pass-' + Math.random().toString(36).slice(2);
  const hash = hashPassword(secret);
  assert.ok(hash.startsWith('scrypt:'));
  assert.equal(hash.includes(secret), false);
  assert.equal(verifyPassword(secret, hash), true);
  assert.equal(verifyPassword('wrong-password', hash), false);
  assert.equal(verifyPassword('', hash), false);
  assert.equal(verifyPassword(secret, 'plain-text-hash'), false);
});

test('timingSafeStringEqual handles equal, different, and length-mismatched strings', () => {
  assert.equal(timingSafeStringEqual('AlphaUser', 'AlphaUser'), true);
  assert.equal(timingSafeStringEqual('AlphaUser', 'BetaUser1'), false);
  assert.equal(timingSafeStringEqual('short', 'much-longer-string'), false);
});

test('sortTeamsDescending sorts teams from 100% down to 0% with Turkish tie-break', () => {
  const input = [
    { team_name: 'Zeta', shared_vision_score: 72 },
    { team_name: 'Beta', shared_vision_score: 96 },
    { team_name: 'Alfa', shared_vision_score: 96 },
    { team_name: 'İleri', shared_vision_score: 100 },
    { team_name: 'Gama', shared_vision_score: 45 },
  ];
  const sorted = sortTeamsDescending(input);
  assert.deepEqual(
    sorted.map((t) => `${t.team_name}:${t.shared_vision_score}`),
    ['İleri:100', 'Alfa:96', 'Beta:96', 'Zeta:72', 'Gama:45'],
  );
  // Original array must stay unchanged
  assert.equal(input[0].team_name, 'Zeta');
});

test('filterStudentsByAccess and filterTeamsByAccess enforce per-file RBAC', () => {
  const store = buildSeedStore();
  const s1 = store.students[0];
  const s2 = store.students[1];
  const s3 = store.students[2];

  const importedFiles = [
    {
      id: 'imp_a',
      file_name: 'dosya_a.csv',
      imported_at: new Date().toISOString(),
      count: 1,
      student_ids: [s1.id],
    },
    {
      id: 'imp_b',
      file_name: 'dosya_b.csv',
      imported_at: new Date().toISOString(),
      count: 1,
      student_ids: [s2.id],
    },
  ];

  const teams: TeamRecord[] = [
    {
      id: 'team_a',
      job_id: 'job_test',
      team_name: 'Takım A',
      member_ids: [s1.id],
      member_anon_map: { [s1.id]: s1.filter_payload.anon_id },
      shared_vision_score: 90,
      roles: { [s1.id]: 'Yazılım' },
      rationale: 'A',
      rag_titles: [],
      status: 'proposed',
      track: 'Teknofest',
      grade_band: 'Lise',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
    {
      id: 'team_b',
      job_id: 'job_test',
      team_name: 'Takım B',
      member_ids: [s2.id],
      member_anon_map: { [s2.id]: s2.filter_payload.anon_id },
      shared_vision_score: 85,
      roles: { [s2.id]: 'Tasarım' },
      rationale: 'B',
      rag_titles: [],
      status: 'approved',
      track: 'Teknofest',
      grade_band: 'Lise',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
  ];

  const clientOnlyA = {
    username: 'teacher_a',
    display_name: 'Öğretmen A',
    role: 'client' as const,
    allow_all_files: false,
    allowed_file_ids: ['imp_a'],
  };
  const clientAll = {
    username: 'teacher_all',
    display_name: 'Öğretmen Tümü',
    role: 'client' as const,
    allow_all_files: true,
    allowed_file_ids: [],
  };
  const clientDemo = {
    username: 'teacher_demo',
    display_name: 'Öğretmen Demo',
    role: 'client' as const,
    allow_all_files: false,
    allowed_file_ids: [DEMO_DATASET_ID],
  };

  assert.deepEqual(
    filterStudentsByAccess([s1, s2, s3], importedFiles, clientOnlyA).map((s) => s.id),
    [s1.id],
  );
  assert.deepEqual(
    filterStudentsByAccess([s1, s2, s3], importedFiles, clientDemo).map((s) => s.id),
    [s3.id],
  );
  assert.equal(filterStudentsByAccess([s1, s2, s3], importedFiles, clientAll).length, 3);
  assert.deepEqual(
    filterTeamsByAccess(teams, [s1, s2, s3], importedFiles, clientOnlyA).map((t) => t.id),
    ['team_a'],
  );
  assert.equal(filterTeamsByAccess(teams, [s1, s2, s3], importedFiles, clientAll).length, 2);
});

test('sanitizeCompetitionQuery scrubs emails, phones, numeric IDs, and links before web search', () => {
  const res = sanitizeCompetitionQuery(
    'IEEE ICRA 2026 ali@okul.edu.tr 0532 123 45 67 12345678901 https://ornek.com',
    'Robotik @ali_dev',
  );
  assert.equal(res.cleanName.includes('ali@okul.edu.tr'), false);
  assert.equal(res.cleanName.includes('0532'), false);
  assert.equal(res.cleanName.includes('12345678901'), false);
  assert.equal(res.cleanName.includes('https://'), false);
  assert.equal(res.cleanCategory.includes('@ali_dev'), false);
  assert.ok(res.cleanName.includes('IEEE ICRA 2026'));
  assert.ok(res.query.includes('IEEE ICRA 2026'));
});

test('applyEditProposal executes permitted team edits, supports undo snapshot, and blocks vault/RBAC violations', () => {
  const store = buildSeedStore();
  const s1 = store.students[0];
  const s2 = store.students[1];
  const team: TeamRecord = {
    id: 'team_1',
    job_id: 'job_test',
    team_name: 'İlk Takım',
    member_ids: [s1.id],
    member_anon_map: { [s1.id]: s1.filter_payload.anon_id },
    shared_vision_score: 88,
    roles: { [s1.id]: 'Yazılım' },
    rationale: 'İlk gerekçe',
    rag_titles: [],
    status: 'proposed',
    track: 'Teknofest',
    grade_band: 'Lise',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  store.teams = [team];
  store.unmatched_student_ids = [s2.id];

  // Rename team
  const renameProp: EditProposal = {
    id: 'p1',
    type: 'rename_team',
    team_id: 'team_1',
    team_name: 'İlk Takım',
    summary: 'Takım adını değiştir',
    field_label: 'Takım Adı',
    before_value: 'İlk Takım',
    after_value: 'Kutup İHA',
    rationale: 'Proje odağını daha iyi yansıtıyor.',
    payload: { team_name: 'Kutup İHA' },
  };
  const r1 = applyEditProposal(store, renameProp, new Set(['team_1']), new Set([s1.id, s2.id]));
  assert.equal(r1.ok, true);
  assert.equal(team.team_name, 'Kutup İHA');
  assert.equal(r1.previousTeamSnapshot?.team_name, 'İlk Takım');

  // Add member
  const addProp: EditProposal = {
    id: 'p2',
    type: 'add_member',
    team_id: 'team_1',
    team_name: 'Kutup İHA',
    summary: 'Üye ekle',
    field_label: 'Takım Üyesi',
    before_value: 'Takım dışı',
    after_value: s2.filter_payload.anon_id,
    rationale: 'Donanım eksiğini tamamlar.',
    payload: { student_id: s2.id, role: 'Donanım' },
  };
  const r2 = applyEditProposal(store, addProp, new Set(['team_1']), new Set([s1.id, s2.id]));
  assert.equal(r2.ok, true);
  assert.ok(team.member_ids.includes(s2.id));
  assert.equal(team.roles[s2.id], 'Donanım');
  assert.equal(store.unmatched_student_ids.includes(s2.id), false);

  // Deny RBAC unauthorized team
  const rDenied = applyEditProposal(store, renameProp, new Set(), new Set([s1.id]));
  assert.equal(rDenied.ok, false);

  // Deny adding unauthorized student
  const rDeniedStudent = applyEditProposal(store, addProp, new Set(['team_1']), new Set([s1.id]));
  assert.equal(rDeniedStudent.ok, false);

  // Reject mutating raw student records
  const badProp = {
    id: 'p3',
    type: 'edit_student_vault',
    team_id: 'team_1',
    team_name: 'Kutup İHA',
    summary: 'Öğrenci adını değiştir',
    after_value: 'Sahte İsim',
    payload: { real_name: 'Sahte İsim' },
  } as unknown as EditProposal;
  const rVault = applyEditProposal(store, badProp, new Set(['team_1']), new Set([s1.id, s2.id]));
  assert.equal(rVault.ok, false);
  assert.equal(store.students[0].private_vault.real_name, s1.private_vault.real_name);
});

test('student role isolates students and teams strictly to own membership', () => {
  const store = buildSeedStore();
  const s1 = store.students[0];
  const s2 = store.students[1];

  const teams: TeamRecord[] = [
    {
      id: 't_own',
      job_id: 'j1',
      team_name: 'Kendi Takımı',
      member_ids: [s1.id],
      member_anon_map: { [s1.id]: s1.filter_payload.anon_id },
      shared_vision_score: 92,
      roles: { [s1.id]: 'Yazılım' },
      rationale: 'Test',
      rag_titles: [],
      status: 'approved',
      track: 'Teknofest',
      grade_band: 'Lise',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
    {
      id: 't_other',
      job_id: 'j1',
      team_name: 'Başka Takım',
      member_ids: [s2.id],
      member_anon_map: { [s2.id]: s2.filter_payload.anon_id },
      shared_vision_score: 95,
      roles: { [s2.id]: 'Donanım' },
      rationale: 'Test',
      rag_titles: [],
      status: 'approved',
      track: 'Teknofest',
      grade_band: 'Lise',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
  ];

  const studentByLink = {
    id: 'stu_u1',
    username: 'ogr1',
    display_name: 'Farklı İsim',
    role: 'student' as const,
    linked_student_id: s1.id,
    allow_all_files: false,
    allowed_file_ids: [],
  };

  const studentByTurkishName = {
    id: 'stu_u2',
    username: 'ogr2',
    display_name: s1.private_vault.real_name.toLocaleLowerCase('tr-TR'),
    role: 'student' as const,
    allow_all_files: false,
    allowed_file_ids: [],
  };

  assert.deepEqual(
    filterStudentsByAccess([s1, s2], [], studentByLink).map((s) => s.id),
    [s1.id],
  );
  assert.deepEqual(
    filterTeamsByAccess(teams, [s1, s2], [], studentByLink).map((t) => t.id),
    ['t_own'],
  );
  assert.deepEqual(
    filterTeamsByAccess(teams, [s1, s2], [], studentByTurkishName).map((t) => t.id),
    ['t_own'],
  );
});

test('buildManualTeamRecord supports blank auto-create and single student + topic creation', () => {
  const store = buildSeedStore();
  store.teams = [];
  store.unmatched_student_ids = store.students.map((s) => s.id);

  // Case 1: Single student + topic
  const s1 = store.students[0];
  const singleRes = buildManualTeamRecord({
    store,
    permittedStudents: store.students,
    input: {
      member_ids: [s1.id],
      project_topic: 'Güneş Enerjili Otonom Sera',
      auto_approve: true,
    },
  });
  assert.equal(singleRes.autoPickedCount, 0);
  assert.deepEqual(singleRes.team.member_ids, [s1.id]);
  assert.equal(singleRes.team.project_topic, 'Güneş Enerjili Otonom Sera');
  assert.equal(singleRes.team.status, 'approved');
  assert.ok(singleRes.team.team_name.length > 0);
  assert.equal(store.unmatched_student_ids.includes(s1.id), false);

  // Case 2: Blank auto-generate picks remaining students automatically
  const blankRes = buildManualTeamRecord({
    store,
    permittedStudents: store.students,
    input: {},
  });
  assert.ok(blankRes.autoPickedCount >= 2);
  assert.ok(blankRes.team.member_ids.length >= 2);
  assert.ok(Boolean(blankRes.team.project_title));
  assert.ok(Boolean(blankRes.team.project_purpose));
});

test('applyEditProposal supports update_project_details with roadmap regeneration and blocks student role', () => {
  const store = buildSeedStore();
  const s1 = store.students[0];
  const team: TeamRecord = {
    id: 'team_proj',
    job_id: 'j1',
    team_name: 'Alfa Takım',
    member_ids: [s1.id],
    member_anon_map: { [s1.id]: s1.filter_payload.anon_id },
    shared_vision_score: 90,
    roles: { [s1.id]: 'Yazılım' },
    rationale: 'İlk gerekçe',
    rag_titles: [],
    status: 'approved',
    track: 'Teknofest',
    grade_band: 'Lise',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  store.teams = [team];

  const prop: EditProposal = {
    id: 'p_proj',
    type: 'update_project_details',
    team_id: 'team_proj',
    team_name: 'Alfa Takım',
    summary: 'Proje başlığını ve konusunu güncelle',
    field_label: 'Proje Bilgileri',
    before_value: 'Belirsiz',
    after_value: 'Akıllı Yangın İHA · Orman Koruma',
    rationale: 'Yeni konuya göre yol haritası yenilenecek.',
    payload: {
      project_title: 'Akıllı Yangın İHA',
      project_topic: 'Orman Yangını Erken Tespit',
      project_purpose: 'Termal kamera ile yangını erken algılamak.',
      regenerate_roadmap: true,
    },
  };

  // Student role must be rejected
  const deniedStudent = applyEditProposal(store, prop, new Set(['team_proj']), new Set([s1.id]), 'student');
  assert.equal(deniedStudent.ok, false);

  // Staff role succeeds and signals roadmap regeneration
  const applied = applyEditProposal(store, prop, new Set(['team_proj']), new Set([s1.id]), 'client');
  assert.equal(applied.ok, true);
  assert.equal(applied.shouldRegenerateRoadmap, true);
  assert.equal(team.project_title, 'Akıllı Yangın İHA');
  assert.equal(team.project_topic, 'Orman Yangını Erken Tespit');
});

test('generateDocumentPdfBuffer renders valid PDF with Turkish UTF-8 characters', async () => {
  const buf = await generateDocumentPdfBuffer({
    id: 'doc_test',
    user_id: 'u1',
    title: 'Teknofest Ön Değerlendirme Raporu — Öğrenci Şablonu',
    subtitle: 'BİLSEM & TÜBİTAK Uyumlu Taslak',
    file_name: 'on-degerlendirme.pdf',
    doc_type: 'Ön Değerlendirme',
    sections: [
      {
        heading: '1. Proje Özeti ve Amaç',
        body: 'Öğrencilerimizin geliştirdiği özgün sistem, çevre dostu enerji yönetimini hedeflemektedir (ğüşöçıİĞÜŞÖÇ).',
        bullets: ['İlk aşama literatür taraması', 'Prototip test ve ölçüm çıktıları'],
      },
    ],
    created_at: new Date().toISOString(),
  });
  assert.ok(Buffer.isBuffer(buf));
  assert.ok(buf.length > 1000);
  assert.equal(buf.subarray(0, 5).toString('ascii'), '%PDF-');
});

