import { GoogleGenAI } from '@google/genai';
import type { HardFilterRules } from '../src/types';
import { maskApiKey } from './privacy';
import { readLocalStrataConfig } from './store';

export interface ActiveProviderInfo {
  mode: 'strata' | 'gemini' | 'unconfigured';
  providerLabel: string;
  model: string | null;
  maskedStrataUrl: string | null;
  strataEnabled: boolean;
}

export function maskUrl(urlStr: string): string {
  try {
    const u = new URL(urlStr);
    const isIpv4 = /^(\d{1,3}\.){3}\d{1,3}$/.test(u.hostname);
    let maskedHost = u.hostname;
    if (isIpv4) {
      const octets = u.hostname.split('.');
      maskedHost = `${octets[0]}.${octets[1]}.x.x`;
    } else if (u.hostname.endsWith('.ts.net')) {
      const parts = u.hostname.split('.');
      // e.g. strata-srv.tail12ab34.ts.net -> strata-srv.••••.ts.net
      maskedHost =
        parts.length >= 4
          ? `${parts[0]}.••••.${parts.slice(-2).join('.')}`
          : u.hostname;
    }
    return `${u.protocol}//${maskedHost}${u.port ? `:${u.port}` : ''}${u.pathname}`;
  } catch {
    return 'Geçersiz URL';
  }
}

export function validateStrataBaseUrl(rawUrl: string): string {
  let trimmed = (rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new Error(
      'Strata sunucu adresi boş bırakılamaz (ör. https://sunucu.tail12345.ts.net/v1 veya http://sunucu.tail12345.ts.net:8080/v1).',
    );
  }
  // If user pasted a bare MagicDNS hostname (e.g. strata.tail12345.ts.net:8080/v1), default to http://
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
    trimmed = `http://${trimmed}`;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(
      'Geçersiz adres formatı. Örnek: https://sunucu.tail12345.ts.net/v1 veya http://sunucu.tail12345.ts.net:8080/v1',
    );
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Yalnızca http:// veya https:// adresleri desteklenir.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('URL içinde kullanıcı adı veya şifre bulundurmayın; API anahtarını ayrı alana girin.');
  }
  if (parsed.hostname === '169.254.169.254' || parsed.hostname === 'metadata.google.internal') {
    throw new Error('Bu adres güvenlik nedeniyle kullanılamaz.');
  }
  // Auto-append /v1 if user entered only scheme://host(:port)
  if (!parsed.pathname || parsed.pathname === '/') {
    parsed.pathname = '/v1';
  }
  return parsed.toString().replace(/\/+$/, '');
}

export function getActiveProvider(): ActiveProviderInfo {
  const local = readLocalStrataConfig();
  if (local && local.enabled && local.baseUrl && local.apiKey) {
    return {
      mode: 'strata',
      providerLabel: 'Strata Bağlı (Yerel)',
      model: local.model || 'Otomatik Model',
      maskedStrataUrl: maskUrl(local.baseUrl),
      strataEnabled: true,
    };
  }
  if (local && local.enabled && (!local.baseUrl || !local.apiKey)) {
    return {
      mode: 'unconfigured',
      providerLabel: 'Strata Bekleniyor',
      model: null,
      maskedStrataUrl: local.baseUrl ? maskUrl(local.baseUrl) : null,
      strataEnabled: true,
    };
  }
  if (process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 5) {
    return {
      mode: 'gemini',
      providerLabel: 'AI Studio Önizleme (Gemini)',
      model: 'gemini-helium',
      maskedStrataUrl: null,
      strataEnabled: false,
    };
  }
  return {
    mode: 'unconfigured',
    providerLabel: 'Strata Bekleniyor',
    model: null,
    maskedStrataUrl: null,
    strataEnabled: false,
  };
}

export async function testStrataConnection(
  baseUrlInput: string,
  apiKeyInput: string,
): Promise<{
  ok: boolean;
  baseUrl: string;
  models: string[];
  detectedModel: string;
  maskedKey: string;
}> {
  const baseUrl = validateStrataBaseUrl(baseUrlInput);
  const apiKey = (apiKeyInput || '').trim();
  if (!apiKey) {
    throw new Error('Strata API anahtarı boş bırakılamaz (ör. sk-strata-...).');
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(`${baseUrl}/models`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });

    if (res.status === 401 || res.status === 403) {
      throw new Error(
        `Strata kimlik doğrulama hatası (HTTP ${res.status}): API anahtarı yanlış, eksik veya maskelenmiş (${maskApiKey(apiKey)}).`,
      );
    }
    if (!res.ok) {
      const bodyText = await res.text().catch(() => '');
      throw new Error(
        `Strata /models isteği başarısız (HTTP ${res.status})${bodyText ? `: ${bodyText.slice(0, 180)}` : ''}`,
      );
    }

    const data = (await res.json()) as { data?: Array<{ id?: string }> };
    const models = Array.isArray(data?.data)
      ? data.data.map((m) => String(m?.id || '').trim()).filter(Boolean)
      : [];

    if (models.length === 0) {
      throw new Error('Strata sunucusu yanıt verdi ancak yüklü model listesi boş döndü.');
    }

    return {
      ok: true,
      baseUrl,
      models,
      detectedModel: models[0],
      maskedKey: maskApiKey(apiKey),
    };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error(
        'Strata sunucusuna bağlantı zaman aşımına uğradı (12 sn). Tailscale MagicDNS bağlantısını ve port bilgisini kontrol edin.',
      );
    }
    if (err instanceof Error && err.message.startsWith('Strata')) {
      throw err;
    }
    const detail = err instanceof Error ? err.message : 'Ağ hatası';
    const causeCode = (err as { cause?: { code?: string } })?.cause?.code;
    const dnsHint =
      causeCode === 'ENOTFOUND' || detail.includes('ENOTFOUND')
        ? ' MagicDNS adı çözümlenemedi; Tailscale istemcisinin açık ve MagicDNS’in etkin olduğundan emin olun.'
        : ' Tailscale bağlantısının ve protokolün (http:// veya https://) doğru olduğundan emin olun.';
    throw new Error(
      `Strata sunucusuna ulaşılamadı (${baseUrl}): ${detail}.${dnsHint}`,
    );
  } finally {
    clearTimeout(timeout);
  }
}

export async function callLLMForMatching(params: {
  systemPrompt: string;
  userPrompt: string;
  rules: HardFilterRules;
}): Promise<{ rawText: string; provider: 'strata' | 'gemini'; model: string }> {
  const local = readLocalStrataConfig();

  // STRICT GUARANTEE: Once Strata is enabled, NEVER fall back to Gemini automatically!
  if (local && local.enabled) {
    if (!local.baseUrl || !local.apiKey) {
      throw new Error(
        'Strata modu etkin ancak bağlantı adresi veya API anahtarı eksik. KVKK güvenliği nedeniyle Gemini yedeğine geçilmedi.',
      );
    }
    const baseUrl = validateStrataBaseUrl(local.baseUrl);
    const model = local.model || 'default';
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 120000);

    try {
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${local.apiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.2,
          messages: [
            { role: 'system', content: params.systemPrompt },
            { role: 'user', content: params.userPrompt },
          ],
        }),
        signal: controller.signal,
      });

      if (res.status === 401 || res.status === 403) {
        throw new Error(
          `Strata HTTP ${res.status}: API anahtarı reddedildi. Bağlantı Ayarları'ndan anahtarı kontrol edin.`,
        );
      }
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new Error(`Strata HTTP ${res.status}: ${body.slice(0, 260)}`);
      }

      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const rawText = data?.choices?.[0]?.message?.content?.trim() || '';
      if (!rawText) {
        throw new Error('Strata boş yanıt döndürdü.');
      }
      return { rawText, provider: 'strata', model };
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new Error('Strata yanıtı zaman aşımına uğradı (120 sn).');
      }
      throw new Error(
        err instanceof Error
          ? `${err.message} (KVKK güvenliği gereği bulut yedeğine geçilmedi.)`
          : 'Strata bağlantı hatası.',
      );
    } finally {
      clearTimeout(timeout);
    }
  }

  // AI Studio Preview Mode (server-side Gemini API with fictional data)
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (!geminiKey) {
    throw new Error(
      'Aktif yapay zeka sağlayıcısı bulunamadı. Mac üzerinde Bağlantı Ayarları’ndan Strata sunucusunu yapılandırın veya AI Studio’da GEMINI_API_KEY tanımlayın.',
    );
  }

  const ai = new GoogleGenAI({
    apiKey: geminiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    system_instruction: params.systemPrompt,
    input: params.userPrompt,
    store: false,
    generation_config: {
      thinking_level: 'low',
    },
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          teams: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                team_name: { type: 'string' },
                member_ids: {
                  type: 'array',
                  items: { type: 'string' },
                },
                shared_vision_score: { type: 'number' },
                roles: {
                  type: 'object',
                  additionalProperties: { type: 'string' },
                },
                rationale: { type: 'string' },
              },
              required: ['team_name', 'member_ids', 'shared_vision_score', 'roles', 'rationale'],
            },
          },
          unmatched_ids: {
            type: 'array',
            items: { type: 'string' },
          },
        },
        required: ['teams', 'unmatched_ids'],
      },
    },
  });

  const rawText = interaction.output_text?.trim() || '';
  if (!rawText) {
    throw new Error('Gemini boş yanıt döndürdü.');
  }

  return { rawText, provider: 'gemini', model: 'gemini-helium' };
}
