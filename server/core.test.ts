import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateAnonId,
  maskApiKey,
  maskTurkishName,
  normalizeSkills,
  scrubPII,
} from './privacy';
import {
  buildTfIdfIndex,
  chunkRegulationText,
  cosineSimilarity,
  retrieveRelevantChunks,
  vectorizeQuery,
} from './vectorEngine';
import {
  buildMatchingBatches,
  buildUtf8BomCsv,
  stripMarkdownJsonFences,
  validateMatchingOutput,
} from './matchingLogic';
import { formatStrataFetchError, maskUrl, validateStrataBaseUrl } from './llmAdapter';
import { buildBatchCandidatePayload } from './matchingQueue';
import { didDependenciesChange, validateGitRemoteUrl } from './updater';
import { buildSeedStore, DEFAULT_RULES } from './seedData';

test('maskTurkishName handles Turkish chars, whitespace, and newlines', () => {
  assert.equal(maskTurkishName('Çınar Uysal'), 'Ç*** U***');
  assert.equal(maskTurkishName('  ipek   demirtaş \n'), 'İ*** D***');
  assert.equal(maskTurkishName('Ömer Faruk Tekin'), 'Ö*** F*** T***');
  assert.equal(maskTurkishName(''), 'Ö***');
});

test('scrubPII removes emails, Turkish phones, TC IDs, handles, URLs, name, and institution', () => {
  const input =
    "Ben Çınar Uysal, Kuzeyşehir BİLSEM'de okuyorum. Bana cinar@ornek.edu.tr, 0532 123 45 67, +905441112233, 12345678901, @cinar_dev ve https://github.com/cinar üzerinden ulaşabilirsiniz.";
  const result = scrubPII(input, {
    realName: 'Çınar Uysal',
    institutionName: 'Kuzeyşehir BİLSEM',
  });
  assert.ok(result.cleaned.includes('[EPOSTA]'));
  assert.ok(result.cleaned.includes('[TEL]'));
  assert.ok(result.cleaned.includes('[NO]'));
  assert.ok(result.cleaned.includes('[HESAP]'));
  assert.ok(result.cleaned.includes('[LINK]'));
  assert.ok(result.cleaned.includes('[İSİM]'));
  assert.ok(result.cleaned.includes('[KURUM]'));
  assert.equal(result.cleaned.includes('cinar@ornek.edu.tr'), false);
  assert.equal(result.cleaned.includes('0532 123 45 67'), false);
  assert.equal(result.cleaned.includes('12345678901'), false);
  assert.equal(result.cleaned.includes('Çınar'), false);
  assert.equal(result.cleaned.includes('Kuzeyşehir'), false);
  assert.ok(result.warnings.length >= 5);
});

test('generateAnonId generates unique CAND_xxxx tokens', () => {
  const seen = new Set<string>();
  for (let i = 0; i < 50; i++) {
    const id = generateAnonId(seen);
    assert.match(id, /^CAND_[0-9A-F]{4,6}$/);
  }
  assert.equal(seen.size, 50);
});

test('maskApiKey never exposes raw Strata key', () => {
  assert.equal(maskApiKey('sk-strata-1234567890abcdef'), 'sk-strata-••••');
  assert.equal(maskApiKey('sk-abcdef123456'), 'sk-••••');
  assert.equal(maskApiKey(''), '');
});

test('normalizeSkills lowercases with Turkish locale and deduplicates', () => {
  assert.deepEqual(normalizeSkills('Python, OpenCV; İstatistik, python'), [
    'python',
    'opencv',
    'istatistik',
  ]);
});

test('TF-IDF cosine similarity ranks domain-relevant docs higher', () => {
  const idx = buildTfIdfIndex([
    { id: 'uav', text: 'Otonom keşif İHA termal kamera orman yangını erken tespit OpenCV' },
    { id: 'bio', text: 'Biyopolimer film üretimi zeytin karasuyu çevre dostu ambalaj' },
    { id: 'pot', text: 'Akıllı saksı toprak nemi sensörü otomatik sulama güneş enerjili' },
  ]);
  const q = vectorizeQuery('termal sensör ile yangın tespiti yapan otonom drone', idx.idf);
  const sUav = cosineSimilarity(q, idx.vectors.get('uav')!);
  const sBio = cosineSimilarity(q, idx.vectors.get('bio')!);
  assert.ok(sUav > sBio);
  assert.ok(sUav > 0.15);
});

test('chunkRegulationText produces bounded chunks and retrieveRelevantChunks picks top results', () => {
  const longText = Array.from(
    { length: 8 },
    (_, i) =>
      `Bölüm ${i + 1}: Teknofest ve BİLSEM proje takımları tamamlayıcı rollerle çalışmalıdır. Donanım, yazılım, tasarım ve raporlama dengesi kurulur.`,
  ).join('\n\n');
  const chunks = chunkRegulationText('reg_1', longText, 500, 800);
  assert.ok(chunks.length >= 2);
  for (const c of chunks) {
    assert.ok(c.text.length <= 920);
  }
  const retrieved = retrieveRelevantChunks(
    'tamamlayıcı roller yazılım donanım',
    [
      {
        id: 'reg_1',
        title: 'Test Rehberi',
        track: 'Teknofest',
        created_at: new Date().toISOString(),
        char_count: longText.length,
        chunks,
      },
    ],
    'Teknofest',
    3,
  );
  assert.equal(retrieved.length, Math.min(3, chunks.length));
});

test('stripMarkdownJsonFences and validateMatchingOutput enforce strict schema rules', () => {
  const fenced = '```json\n{"teams":[{"team_name":"Yangın İHA","member_ids":["CAND_A1B2","CAND_C3D4"],"shared_vision_score":91,"roles":{"CAND_A1B2":"Yazılım","CAND_C3D4":"Donanım"},"rationale":"Uyumlu."}],"unmatched_ids":["CAND_E5F6"]}\n```';
  const stripped = stripMarkdownJsonFences(fenced);
  assert.ok(stripped.startsWith('{') && stripped.endsWith('}'));

  const ok = validateMatchingOutput(
    fenced,
    ['CAND_A1B2', 'CAND_C3D4', 'CAND_E5F6'],
    DEFAULT_RULES,
  );
  assert.equal(ok.valid, true);
  assert.equal(ok.teams.length, 1);
  assert.deepEqual(ok.unmatched_ids, ['CAND_E5F6']);

  // Reject hallucinated ID
  const badId = JSON.stringify({
    teams: [
      {
        team_name: 'Hatalı Takım',
        member_ids: ['CAND_A1B2', 'CAND_9999'],
        shared_vision_score: 80,
        roles: {},
        rationale: 'x',
      },
    ],
  });
  const resBad = validateMatchingOutput(badId, ['CAND_A1B2', 'CAND_C3D4'], DEFAULT_RULES);
  assert.equal(resBad.valid, false);
  assert.ok(resBad.errors.length > 0);

  // Reject duplicate member across teams
  const dup = JSON.stringify({
    teams: [
      { team_name: 'T1', member_ids: ['CAND_A1B2', 'CAND_C3D4'], shared_vision_score: 80, roles: {}, rationale: 'x' },
      { team_name: 'T2', member_ids: ['CAND_C3D4', 'CAND_E5F6'], shared_vision_score: 80, roles: {}, rationale: 'y' },
    ],
  });
  const resDup = validateMatchingOutput(
    dup,
    ['CAND_A1B2', 'CAND_C3D4', 'CAND_E5F6'],
    DEFAULT_RULES,
  );
  assert.equal(resDup.valid, false);
});

test('seed store builds 14 fictional students and clean batch pools', () => {
  const store = buildSeedStore();
  assert.equal(store.students.length, 14);
  assert.equal(store.regulations.length, 2);
  const batches = buildMatchingBatches(store.students, store.rules);
  assert.ok(batches.length >= 3); // Lise Teknofest, Lise TÜBİTAK, Ortaokul BİLSEM
  const totalInBatches = batches.reduce((acc, b) => acc + b.students.length, 0);
  assert.equal(totalInBatches, 14);
});

test('buildUtf8BomCsv adds BOM and neutralizes formula injection', () => {
  const csv = buildUtf8BomCsv(['Ad', 'Not'], [['=SUM(A1)', 'Normal; değer']]);
  assert.equal(csv.charCodeAt(0), 0xfeff);
  assert.ok(csv.includes("'=SUM(A1)"));
  assert.ok(csv.includes('"Normal; değer"'));
});

test('validateStrataBaseUrl and maskUrl handle Tailscale MagicDNS and IPv4 cleanly', () => {
  assert.equal(
    validateStrataBaseUrl('https://strata-box.tail9a2b3c.ts.net'),
    'https://strata-box.tail9a2b3c.ts.net/v1',
  );
  assert.equal(
    validateStrataBaseUrl('http://strata-box.tail9a2b3c.ts.net:8080/v1/'),
    'http://strata-box.tail9a2b3c.ts.net:8080/v1',
  );
  assert.equal(
    validateStrataBaseUrl('strata-box.tail9a2b3c.ts.net:8080'),
    'http://strata-box.tail9a2b3c.ts.net:8080/v1',
  );
  assert.equal(
    validateStrataBaseUrl('http://100.110.24.8:8080'),
    'http://100.110.24.8:8080/v1',
  );
  assert.equal(
    maskUrl('https://strata-box.tail9a2b3c.ts.net/v1'),
    'https://strata-box.••••.ts.net/v1',
  );
  assert.equal(
    maskUrl('http://100.110.24.8:8080/v1'),
    'http://100.110.x.x:8080/v1',
  );
  assert.throws(() => validateStrataBaseUrl('http://169.254.169.254/v1'));
  assert.throws(() => validateStrataBaseUrl('ftp://strata-box.tail9a2b3c.ts.net:8080/v1'));
});

test('validateGitRemoteUrl enforces safe HTTPS repository URLs', () => {
  assert.equal(
    validateGitRemoteUrl('https://github.com/user/tunga-ai.git/'),
    'https://github.com/user/tunga-ai.git',
  );
  assert.throws(() => validateGitRemoteUrl('http://github.com/user/tunga-ai.git'));
  assert.throws(() => validateGitRemoteUrl('file:///tmp/repo'));
  assert.throws(() => validateGitRemoteUrl('--upload-pack=evil'));
  assert.throws(() => validateGitRemoteUrl('https://token@github.com/user/repo.git'));
});

test('didDependenciesChange skips npm install when only app code changes', () => {
  assert.equal(didDependenciesChange(['src/App.tsx', 'server/llmAdapter.ts']), false);
  assert.equal(didDependenciesChange(['src/App.tsx', 'package.json']), true);
  assert.equal(didDependenciesChange(['package-lock.json']), true);
});

test('formatStrataFetchError surfaces underlying cause codes and protocol/DNS hints', () => {
  const errNotFound = new Error('fetch failed', { cause: { code: 'ENOTFOUND' } });
  const msgDns = formatStrataFetchError(errNotFound, 'https://srv.tail123.ts.net/v1', 300);
  assert.ok(msgDns.includes('ENOTFOUND'));
  assert.ok(msgDns.includes('MagicDNS'));

  const errSsl = new Error('fetch failed', { cause: { code: 'ERR_SSL_WRONG_VERSION_NUMBER' } });
  const msgSsl = formatStrataFetchError(errSsl, 'https://srv.tail123.ts.net:8080/v1', 300);
  assert.ok(msgSsl.includes('ERR_SSL_WRONG_VERSION_NUMBER'));
  assert.ok(msgSsl.includes('http://'));

  const errAbort = new Error('aborted');
  errAbort.name = 'AbortError';
  assert.ok(formatStrataFetchError(errAbort, 'http://srv.tail123.ts.net:8080/v1', 300).includes('300 sn'));
});

test('buildBatchCandidatePayload hides PII when masked and includes raw fields when unmasked', () => {
  const store = buildSeedStore();
  const s = store.students[0];
  const anonMap = new Map([[s.id, 'CAND_TEST']]);

  const masked = buildBatchCandidatePayload([s], anonMap, false)[0] as Record<string, unknown>;
  assert.equal(masked.anon_id, 'CAND_TEST');
  assert.equal('real_name' in masked, false);
  assert.equal('institution_name' in masked, false);

  const unmasked = buildBatchCandidatePayload([s], anonMap, true)[0] as Record<string, unknown>;
  assert.equal(unmasked.anon_id, 'CAND_TEST');
  assert.equal(unmasked.real_name, s.private_vault.real_name);
  assert.equal(unmasked.institution_name, s.private_vault.institution_name);
  assert.equal(unmasked.project_idea, s.raw_vector_text_fields?.project_idea);
});
