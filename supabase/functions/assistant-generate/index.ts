import { realConnection } from "../_shared/connections.ts";
import { geminiJson, geminiText } from "../_shared/gemini.ts";
import { handleError, HttpError, json, preflight, requireMember } from "../_shared/http.ts";
import { graphBase, graphRequest } from "../_shared/meta.ts";

// "Gerar com IA" for the knowledge base. Returns drafts only: nothing is saved
// until the team reviews and adds the entries it wants.
//   mode "instagram": bio + recent post captions of the connected account
//   mode "site":      text of a web page
//   mode "text":      anything pasted (price list, rules, WhatsApp notes)
//   mode "faq":       likely customer questions answered from the current base
//   mode "improve":   rewrite one entry into a complete, customer-ready answer

const KINDS = ["institutional", "hours", "service", "course", "event", "price", "promotion", "faq"] as const;
type Draft = { kind: string; title: string; content: string; needs_review: boolean };

const ENTRIES_SCHEMA = {
  type: "OBJECT",
  properties: {
    entries: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          kind: { type: "STRING", enum: [...KINDS] },
          title: { type: "STRING" },
          content: { type: "STRING" },
          needs_review: { type: "BOOLEAN" },
        },
        required: ["kind", "title", "content", "needs_review"],
      },
    },
  },
  required: ["entries"],
};

const EXTRACTION_RULES = [
  "Você monta a base de conhecimento que um atendente virtual usará para responder clientes no Instagram.",
  "Escreva em português do Brasil, com frases completas e prontas para o cliente ler (nada de anotações soltas).",
  "Cada item deve tratar de UM assunto e ter um título curto e claro (ex.: \"Planos de associação\", \"Horário de sábado\").",
  "O conteúdo deve ser completo: inclua todos os detalhes úteis da fonte (valores, condições, horários, requisitos, como contratar, onde fica).",
  "NUNCA invente dados. Use somente o que está na fonte. Se algo parecer desatualizado, ambíguo ou for uma suposição, marque needs_review = true e diga no texto o que precisa ser confirmado.",
  "Ignore hashtags, menções, emojis decorativos e frases de marketing sem informação.",
  "Datas: compare com a DATA DE HOJE informada. Promoções, eventos, turmas ou preços divulgados em posts antigos (mais de 60 dias) ou com data já passada devem vir com needs_review = true e o texto deve terminar com \"(Confirmar se ainda está válido.)\".",
  "Seja abrangente: extraia todos os assuntos distintos que um cliente poderia perguntar (em geral de 8 a 20 itens quando a fonte tem conteúdo). Agrupe informações do mesmo assunto num único item completo.",
  "Não repita assuntos que já existem na base atual, a não ser que a fonte traga informação nova; nesse caso, gere o item completo e atualizado.",
  "Tipos: institutional (quem é a empresa, missão, localização, contato), hours (horários), service (serviços/estrutura), course (cursos), event (eventos recorrentes ou datas), price (valores e formas de pagamento), promotion (promoções com validade), faq (pergunta e resposta).",
].join("\n");

function stripHtml(html: string) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, "\"").replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

async function instagramSource(admin: Parameters<typeof realConnection>[0], companyId: string) {
  const conn = await realConnection(admin, companyId);
  const base = graphBase(conn.login_flow);
  const id = encodeURIComponent(conn.ig_user_id);
  const profile: Record<string, any> = await graphRequest(`${base}/${id}?fields=username,name,biography,website`, conn.token).catch(() => ({}));
  const media: Record<string, any> = await graphRequest(`${base}/${id}/media?fields=caption,timestamp&limit=50`, conn.token).catch(() => ({ data: [] }));
  const captions = (media.data || [])
    .filter((item: Record<string, unknown>) => String(item.caption || "").trim().length > 20)
    .map((item: Record<string, unknown>) => `[${String(item.timestamp || "").slice(0, 10)}] ${String(item.caption).slice(0, 1500)}`);
  if (!profile.biography && !captions.length) throw new HttpError(422, "Não encontrei bio nem legendas no Instagram conectado.");
  return [
    `Perfil: @${profile.username || ""} ${profile.name ? `(${profile.name})` : ""}`,
    profile.biography ? `Bio: ${profile.biography}` : "",
    profile.website ? `Site: ${profile.website}` : "",
    "Legendas dos posts mais recentes (data entre colchetes; promoções e eventos antigos podem ter acabado):",
    ...captions,
  ].filter(Boolean).join("\n").slice(0, 30_000);
}

async function siteSource(url: string) {
  let parsed: URL;
  try { parsed = new URL(url); } catch { throw new HttpError(400, "Informe um endereço de site válido (com https://)."); }
  if (!/^https?:$/.test(parsed.protocol)) throw new HttpError(400, "Use um endereço http ou https.");
  if (/^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(parsed.hostname)) throw new HttpError(400, "Endereço não permitido.");
  const response = await fetch(parsed, { headers: { "user-agent": "Mozilla/5.0 (MS Studio Digital knowledge importer)" }, redirect: "follow" });
  if (!response.ok) throw new HttpError(422, `O site respondeu com erro ${response.status}.`);
  const text = stripHtml(await response.text());
  if (text.length < 80) throw new HttpError(422, "Não consegui ler texto suficiente nesse site.");
  return `Conteúdo do site ${parsed.href}:\n${text.slice(0, 30_000)}`;
}

Deno.serve(async (req) => {
  const options = preflight(req);
  if (options) return options;
  try {
    const body = await req.json();
    const companyId = String(body.company_id || "");
    const mode = String(body.mode || "");
    const { admin } = await requireMember(req, companyId);

    const { data: company } = await admin.from("companies").select("name,segment").eq("id", companyId).maybeSingle();
    const companyLine = `Empresa: ${company?.name || ""}${company?.segment ? ` (${company.segment})` : ""}`;
    const versionId = String(body.version_id || "");
    const { data: current } = versionId
      ? await admin.from("knowledge_entries").select("kind,title,content").eq("company_id", companyId).eq("knowledge_version_id", versionId)
      : { data: [] as Record<string, string>[] };
    const currentBase = (current || []).map((entry) => `- [${entry.kind}] ${entry.title}: ${entry.content}`).join("\n") || "(vazia)";

    if (mode === "improve") {
      const title = String(body.title || "").trim();
      const content = String(body.content || "").trim();
      if (!title && !content) throw new HttpError(400, "O item está vazio.");
      const improved = await geminiText(
        [
          "Reescreva um item da base de conhecimento de um atendente virtual de Instagram.",
          "Deixe o texto completo, claro e pronto para o cliente: frases inteiras, organizado, com todos os detalhes do original e do restante da base que tenham relação direta.",
          "NUNCA invente informação nova. Se faltar algo importante (ex.: forma de pagamento, como agendar), escreva no final: \"(Confirmar: ...)\" listando o que falta.",
          "Responda só com o novo texto, sem título, sem markdown.",
        ].join("\n"),
        `${companyLine}\n\nBASE ATUAL:\n${currentBase}\n\nITEM A MELHORAR:\nTítulo: ${title}\nConteúdo: ${content}`,
        { temperature: 0.3, maxOutputTokens: 1024 },
      );
      return json({ content: improved.replace(/\*\*/g, "").trim() });
    }

    let source: string;
    let task: string;
    if (mode === "instagram") {
      source = await instagramSource(admin, companyId);
      task = "Extraia da fonte (Instagram da empresa) todos os itens úteis para atender clientes.";
    } else if (mode === "site") {
      source = await siteSource(String(body.url || ""));
      task = "Extraia do site todos os itens úteis para atender clientes.";
    } else if (mode === "text") {
      source = String(body.text || "").trim().slice(0, 30_000);
      if (source.length < 20) throw new HttpError(400, "Cole um texto com mais informações.");
      task = "Organize o texto fornecido em itens da base de conhecimento.";
    } else if (mode === "faq") {
      if (!current?.length) throw new HttpError(400, "Adicione alguns conhecimentos antes de gerar perguntas frequentes.");
      source = currentBase;
      task = "Crie de 8 a 12 perguntas frequentes que clientes desse negócio costumam mandar no Instagram (tipo faq). O título é a pergunta como o cliente escreveria; o conteúdo é a resposta completa usando SOMENTE a base atual. Se a base não responder, não crie a pergunta.";
    } else {
      throw new HttpError(400, "Modo de geração inválido.");
    }

    const result = await geminiJson<{ entries: Draft[] }>(
      EXTRACTION_RULES,
      `DATA DE HOJE: ${new Date().toISOString().slice(0, 10)}\n${companyLine}\n\nTAREFA: ${task}\n\nBASE ATUAL (não duplicar):\n${currentBase}\n\nFONTE:\n${source}`,
      ENTRIES_SCHEMA,
      { maxOutputTokens: 8192 },
    );
    const entries = (result.entries || [])
      .filter((entry) => entry && String(entry.title || "").trim() && String(entry.content || "").trim())
      .map((entry) => ({
        kind: (KINDS as readonly string[]).includes(entry.kind) ? entry.kind : "faq",
        title: String(entry.title).trim().slice(0, 140),
        content: String(entry.content).replace(/\*\*/g, "").trim().slice(0, 4000),
        needs_review: Boolean(entry.needs_review),
      }))
      .slice(0, 30);
    return json({ entries });
  } catch (error) { return handleError(error); }
});
