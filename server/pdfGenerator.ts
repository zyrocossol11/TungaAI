import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import type { GeneratedDocument, TeamRoadmap, TeamViewRecord } from '../src/types';

function resolveFontPaths(): { regular: string | null; bold: string | null } {
  const candidates = [
    {
      regular: path.resolve(process.cwd(), 'server/fonts/DejaVuSans.ttf'),
      bold: path.resolve(process.cwd(), 'server/fonts/DejaVuSans-Bold.ttf'),
    },
    {
      regular: '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
      bold: '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    },
  ];
  for (const c of candidates) {
    if (fs.existsSync(c.regular)) {
      return {
        regular: c.regular,
        bold: fs.existsSync(c.bold) ? c.bold : c.regular,
      };
    }
  }
  return { regular: null, bold: null };
}

export function sanitizePdfFilename(name: string): string {
  const trMap: Record<string, string> = {
    ç: 'c',
    Ç: 'C',
    ğ: 'g',
    Ğ: 'G',
    ı: 'i',
    İ: 'I',
    ö: 'o',
    Ö: 'O',
    ş: 's',
    Ş: 'S',
    ü: 'u',
    Ü: 'U',
  };
  const replaced = String(name || 'tunga-rapor')
    .split('')
    .map((ch) => trMap[ch] || ch)
    .join('');
  const cleaned = replaced
    .toLowerCase()
    .replace(/\.pdf$/i, '')
    .replace(/[^a-z0-9\-_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
  return `${cleaned || 'tunga-rapor'}.pdf`;
}

export async function generateDocumentPdfBuffer(docData: GeneratedDocument): Promise<Buffer> {
  const fonts = resolveFontPaths();

  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: 52, bottom: 52, left: 52, right: 52 },
      info: {
        Title: docData.title,
        Author: 'Tunga AI',
        Subject: docData.doc_type,
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    if (fonts.regular) {
      doc.registerFont('TungaRegular', fonts.regular);
      doc.registerFont('TungaBold', fonts.bold || fonts.regular);
    }

    const regularFont = fonts.regular ? 'TungaRegular' : 'Helvetica';
    const boldFont = fonts.bold ? 'TungaBold' : 'Helvetica-Bold';

    // Institutional Header Band
    doc
      .font(boldFont)
      .fontSize(9.5)
      .fillColor('#0F766E')
      .text(`TUNGA AI  ·  ${(docData.doc_type || 'PROJE RAPORU').toLocaleUpperCase('tr-TR')}`, {
        align: 'left',
      });

    doc.moveDown(0.35);

    doc
      .font(boldFont)
      .fontSize(19)
      .fillColor('#0F172A')
      .text(docData.title || 'Proje Raporu');

    if (docData.subtitle || docData.competition_name) {
      doc.moveDown(0.25);
      doc
        .font(regularFont)
        .fontSize(10.5)
        .fillColor('#475569')
        .text(
          [docData.competition_name, docData.subtitle]
            .filter(Boolean)
            .join('  ·  '),
        );
    }

    doc.moveDown(0.45);
    const ruleY = doc.y;
    doc
      .strokeColor('#CBD5E1')
      .lineWidth(1)
      .moveTo(52, ruleY)
      .lineTo(543, ruleY)
      .stroke();
    doc.moveDown(0.8);

    // Sections
    for (const sec of docData.sections || []) {
      if (doc.y > 700) {
        doc.addPage();
      }
      doc
        .font(boldFont)
        .fontSize(12.5)
        .fillColor('#0F766E')
        .text(sec.heading || 'Bölüm');

      doc.moveDown(0.25);

      if (sec.body && sec.body.trim()) {
        doc
          .font(regularFont)
          .fontSize(10.2)
          .fillColor('#1E293B')
          .text(sec.body.trim(), {
            lineGap: 3.5,
            align: 'left',
          });
        doc.moveDown(0.35);
      }

      if (Array.isArray(sec.bullets) && sec.bullets.length > 0) {
        for (const bullet of sec.bullets) {
          const text = String(bullet || '').trim();
          if (!text) continue;
          if (doc.y > 745) {
            doc.addPage();
          }
          doc
            .font(regularFont)
            .fontSize(10)
            .fillColor('#334155')
            .text(`•  ${text}`, {
              indent: 10,
              lineGap: 2.5,
            });
        }
        doc.moveDown(0.4);
      }

      doc.moveDown(0.45);
    }

    doc.moveDown(0.5);
    doc
      .font(regularFont)
      .fontSize(8.5)
      .fillColor('#64748B')
      .text(
        `Oluşturulma Tarihi: ${new Date(docData.created_at || Date.now()).toLocaleDateString('tr-TR')}  ·  Tunga AI Proje Yönetim Platformu`,
        { align: 'right' },
      );

    doc.end();
  });
}

export function buildRoadmapDocument(
  team: TeamViewRecord,
  roadmap: TeamRoadmap,
  userId: string,
): GeneratedDocument {
  const sections: GeneratedDocument['sections'] = [
    {
      heading: '1. Proje Künyesi ve Özet',
      body: [
        team.project_title ? `Proje Başlığı: ${team.project_title}` : '',
        team.project_topic ? `Proje Konusu: ${team.project_topic}` : '',
        team.project_purpose ? `Proje Amacı: ${team.project_purpose}` : '',
        `Takım Üyeleri: ${team.members.map((m) => `${m.display_name || m.anon_id} (${m.assigned_role})`).join(', ')}`,
        roadmap.summary,
      ]
        .filter(Boolean)
        .join('\n\n'),
    },
    {
      heading: `2. Başvuru Formatı: ${roadmap.format_overview.document_type}`,
      body: 'Yarışma / konferans değerlendirme ağırlıkları ve dikkat edilecek temel kurallar:',
      bullets: [
        ...roadmap.format_overview.evaluation_criteria.map(
          (c) => `${c.criterion} (${c.weight}): ${c.tip}`,
        ),
        ...roadmap.format_overview.disqualification_warnings.map((w) => `Uyarı: ${w}`),
      ],
    },
    {
      heading: '3. Aşamalı Takım Yol Haritası',
      body: 'Takımın başlangıçtan teslim aşamasına kadar izleyeceği haftalık çalışma planı:',
      bullets: roadmap.phases.map(
        (p) => `${p.order}. ${p.title} (${p.duration}) — ${p.goal} [Çıktılar: ${p.deliverables.join(', ')}]`,
      ),
    },
    {
      heading: '4. Kişi Bazlı Sıralı Görev ve Araştırma Planı',
      body: 'Her ekip üyesinin sırasıyla yürüteceği araştırma ve teslim sorumlulukları:',
      bullets: roadmap.member_tasks.flatMap((mt) => {
        const live = team.members.find((m) => m.student_id === mt.student_id);
        const name = live?.display_name || mt.display_name;
        return mt.steps.map(
          (s) =>
            `${name} (${mt.role}) · Adım ${s.order} (${s.duration}): ${s.action} | Araştırma: ${s.research_topic} | Teslim: ${s.deliverable}`,
        );
      }),
    },
    ...roadmap.pre_evaluation_template.map((sec) => ({
      heading: `Şablon — ${sec.section}`,
      body: `${sec.limit_note ? `[${sec.limit_note}] ` : ''}${sec.guidance}\n\nTaslak Başlangıç Metni:\n${sec.starter_text}`,
      bullets: sec.checklist,
    })),
  ];

  const title = team.project_title || `${team.team_name} — ${roadmap.competition_name} Raporu`;
  return {
    id: `doc_rm_${team.id}`,
    user_id: userId,
    title,
    subtitle: `${team.team_name} · ${team.grade_band}`,
    file_name: sanitizePdfFilename(`${team.team_name}-${roadmap.competition_name}-rapor`),
    doc_type: roadmap.format_overview.document_type || 'Ön Değerlendirme Şablonu',
    team_id: team.id,
    competition_name: roadmap.competition_name,
    sections,
    created_at: new Date().toISOString(),
  };
}
