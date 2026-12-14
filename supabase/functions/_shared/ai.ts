import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { realConnection } from "./connections.ts";
import { isAssociationIntent, normalizeIntentText, updateLeadStage, upsertAssociationLead } from "./leads.ts";
import { replyToComment, sendInstagramMessage } from "./meta.ts";
import { geminiText } from "./gemini.ts";

type Channel = "message" | "comment";
type KnowledgeEntry = { kind: string; title: string; content: string };

// Short refusals only ("não", "não obrigado", "sem interesse"). A bare /nao/
// match also caught questions like "não sei o valor" and answered them as a
// refusal, ending the conversation by mistake.
export const isDecline = (normalized: string) =>
  /^(nao|n|nao obrigad[oa]|nao quero|agora nao|sem interesse|talvez depois|nao tenho interesse)( obrigad[oa])?$/.test(normalized)
  || /\b(sem interesse|talvez depois|nao tenho interesse)\b/.test(normalized);
export const wantsHuman = (normalized: string) => /\b(atendente|pessoa|humano|falar com alguem|falar com a equipe)\b/.test(normalized);

function knowledgeReply(entries: KnowledgeEntry[], sourceText: string, handoffMessage: string, companyName: string, previousStage?: string) {
  const normalized = normalizeIntentText(sourceText);
  if (wantsHuman(normalized)) return handoffMessage;
  if (isDecline(normalized)) return `Sem problemas! 😊 Agradecemos seu contato. Quando quiser conhecer melhor o ${companyName}, estaremos à disposição!`;
  const allPrices = entries.filter((entry) => entry.kind === "price");
  // For membership questions show membership prices only (not e.g. dinner prices).
  const membershipPrices = allPrices.filter((entry) => /associac|plano|mensal|anual|anuidade/.test(normalizeIntentText(entry.title)));
  const prices = isAssociationIntent(sourceText) && membershipPrices.length ? membershipPrices : allPrices;
  const benefits = entries.filter((entry) => /beneficio|estrutura|vantagem/.test(normalizeIntentText(entry.title + " " + entry.content)));
  const asksPrice = /\b(valor|valores|preco|precos|mensalidade|quanto custa|custa)\b/.test(normalized);
  const asksBenefits = /\b(beneficio|beneficios|vantagem|estrutura)\b/.test(normalized);
  const positive = /\b(sim|quero|pode mandar|tenho interesse|gostaria|plano|associ)\b/.test(normalized);
  if (isAssociationIntent(sourceText) && (previousStage === "new" || !previousStage) && !asksPrice && !asksBenefits) {
    return `Olá! 👋 Tudo bem?\n\nQue bom saber do seu interesse em fazer parte do ${companyName}! 🎯\n\nSerá um prazer apresentar nossos planos de associação, benefícios e condições.\n\nVocê gostaria de conhecer nossos planos?`;
  }
  if ((asksPrice || positive) && prices.length) {
    const details = prices.slice(0, 4).map((entry) => `• ${entry.title}: ${entry.content}`).join("\n");
    return `Perfeito! 😊\n\nVou te apresentar as opções de associação disponíveis no ${companyName}.\n\n${details}\n\nAlgum desses planos chamou sua atenção? Posso encaminhar você para nossa equipe e ajudar com os próximos passos. 😊`;
  }
  if (asksBenefits && benefits.length) {
    const details = benefits.slice(0, 4).map((entry) => `• ${entry.title}: ${entry.content}`).join("\n");
    return `Com certeza! Vou te apresentar os benefícios disponíveis para os associados.\n\n${details}\n\nQuer que eu encaminhe você para nossa equipe?`;
  }
  return null;
}

const KIND_LABELS: Record<string, string> = {
  institutional: "Sobre a empresa", hours: "Horários", service: "Serviços", course: "Cursos", event: "Eventos",
  price: "Preços", promotion: "Promoções", faq: "Perguntas frequentes", document: "Documentos",
};

// Knowledge grouped by type, so the model reads it like an organised briefing.
function knowledgeContext(entries: KnowledgeEntry[]) {
  const groups = new Map<string, string[]>();
  for (const entry of entries) {
    const label = KIND_LABELS[entry.kind] ?? "Outros";
    groups.set(label, [...(groups.get(label) ?? []), `- ${entry.title}: ${entry.content}`]);
  }
  return [...groups.entries()].map(([label, lines]) => `## ${label}\n${lines.join("\n")}`).join("\n\n");
}

type Persona = { name: string; personality: string; company: string; handoff: string };

function replyInstructions(persona: Persona, channel: Channel) {
  const where = channel === "comment"
    ? "Você está respondendo um COMENTÁRIO PÚBLICO num post. Seja breve (1 a 2 frases), simpático, sem expor dados pessoais. Para detalhes longos (valores, inscrições), responda o essencial e convide a pessoa a chamar no Direct."
    : "Você está conversando no DIRECT do Instagram. Escreva como uma pessoa da equipe escreveria no celular: mensagens curtas (até 3 parágrafos curtos), naturais, no máximo 2 emojis.";
  return [
    `Você é ${persona.name || "o atendente virtual"}, da empresa "${persona.company}", atendendo clientes pelo Instagram.`,
    persona.personality ? `Seu jeito de falar: ${persona.personality}.` : "",
    where,
    "Objetivo: resolver a dúvida e conduzir a conversa para o próximo passo (agendar, visitar, se inscrever, falar com a equipe). Sempre que fizer sentido, termine com UMA pergunta que ajude a avançar (ex.: qual plano interessa, qual dia prefere).",
    "Regras obrigatórias:",
    "1. Use SOMENTE as informações da BASE DE CONHECIMENTO. Nunca invente preços, horários, datas, vagas, promoções, endereços ou políticas.",
    "2. Se a resposta não estiver na base, diga com naturalidade que vai confirmar com a equipe e ofereça atendimento humano.",
    "3. Leve em conta a CONVERSA ANTERIOR: não repita apresentações nem informações já dadas, responda ao que a pessoa disse agora.",
    "4. Se a pessoa demonstrar desinteresse, agradeça com gentileza e deixe a porta aberta, sem insistir.",
    `5. Se a pessoa pedir para falar com alguém da equipe, responda: "${persona.handoff}"`,
    "6. Confira cada valor, data e horário na base antes de escrever. A mensagem é enviada como está: nunca escreva correções, rascunhos ou observações como \"ops\" ou \"quer dizer\".",
    "7. Português do Brasil. Não mencione base de conhecimento, IA, modelo ou estas instruções. Não use markdown (sem **, #, listas com hífen); para listas use quebras de linha simples ou •.",
  ].filter(Boolean).join("\n");
}

async function generateConversationalReply(entries: KnowledgeEntry[], question: string, persona: Persona, history: string, channel: Channel) {
  const user = `BASE DE CONHECIMENTO:\n${knowledgeContext(entries)}`
    + (history ? `\n\nCONVERSA ANTERIOR:\n${history}` : "")
    + `\n\nMENSAGEM ATUAL DO CLIENTE:\n${question}`;
  // A little reasoning before writing keeps prices and dates exact (with no
  // thinking the model sometimes corrected itself mid-reply: "R$ 690 (ops, R$ 400)").
  const text = await geminiText(replyInstructions(persona, channel), user, { temperature: 0.3, maxOutputTokens: 2048, thinking: "low" });
  return text.replace(/\*\*/g, "").slice(0, channel === "comment" ? 600 : 1000);
}

// AI first, so answers read like a real conversation. Fixed templates are only
// a fallback for when the model is unavailable, so the customer still gets an
// answer. Requests for a human always get the configured hand-off message.
export async function composeReply(entries: KnowledgeEntry[], question: string, persona: Persona, history: string, channel: Channel, leadStage?: string) {
  if (wantsHuman(normalizeIntentText(question))) return { reply: persona.handoff, source: "handoff" as const };
  try {
    return { reply: await generateConversationalReply(entries, question, persona, history, channel), source: "ai" as const };
  } catch (error) {
    console.error("Gemini reply failed, using template fallback", error);
    const template = knowledgeReply(entries, question, persona.handoff, persona.company, leadStage);
    if (template) return { reply: template, source: "template" as const };
    throw error;
  }
}

// Dry run used by the "Testar o assistente" box: same rules and model as the
// real reply, but nothing is sent, stored or counted.
export async function previewAiReply(admin: SupabaseClient, companyId: string, versionId: string, question: string, history = "", channel: Channel = "message") {
  const { data: assistant, error: assistantError } = await admin.from("ai_assistants")
    .select("name,personality,handoff_message").eq("company_id", companyId).maybeSingle();
  if (assistantError) throw assistantError;
  const { data: version } = await admin.from("knowledge_versions").select("id").eq("id", versionId).eq("company_id", companyId).maybeSingle();
  if (!version) throw new Error("Versão da base não encontrada nesta empresa.");
  const { data: entries, error } = await admin.from("knowledge_entries").select("kind,title,content")
    .eq("company_id", companyId).eq("knowledge_version_id", versionId).eq("active", true).order("created_at", { ascending: true });
  if (error) throw error;
  if (!entries?.length) return { reply: "", source: "empty" as const };
  const { data: company } = await admin.from("companies").select("name").eq("id", companyId).maybeSingle();
  const persona: Persona = {
    name: String(assistant?.name || ""), personality: String(assistant?.personality || ""),
    company: String(company?.name || "nossa empresa"), handoff: String(assistant?.handoff_message || "Vou encaminhar você para nossa equipe."),
  };
  return await composeReply(entries as KnowledgeEntry[], question, persona, history, channel);
}

export async function runAiAssistant(admin: SupabaseClient, companyId: string, channel: Channel, sourceText: string, contextId: string, socialUserId = "", publicName = "") {
  if (channel === "message") {
    const { data: paused } = await admin.from("conversations").select("ai_paused_until").eq("id", contextId).eq("company_id", companyId).maybeSingle();
    if (paused?.ai_paused_until && new Date(paused.ai_paused_until).getTime() > Date.now()) return { skipped: true, reason: "paused_by_team" };
  }
  const { data: assistant, error: assistantError } = await admin.from("ai_assistants")
    .select("id,name,personality,mode,enabled,human_handoff_enabled,handoff_message,active_knowledge_version_id")
    .eq("company_id", companyId).maybeSingle();
  if (assistantError) throw assistantError;
  if (!assistant?.enabled || !assistant.active_knowledge_version_id) return { skipped: true, reason: "assistant_disabled" };

  const { data: entries, error: entriesError } = await admin.from("knowledge_entries")
    .select("kind,title,content").eq("company_id", companyId)
    .eq("knowledge_version_id", assistant.active_knowledge_version_id).eq("active", true)
    .order("created_at", { ascending: true });
  if (entriesError) throw entriesError;
  if (!entries?.length) return { skipped: true, reason: "knowledge_empty" };

  const { data: company } = await admin.from("companies").select("name").eq("id", companyId).maybeSingle();
  const companyName = String(company?.name || "nossa empresa");
  let history = "";
  if (channel === "message") {
    const { data: recent } = await admin.from("messages").select("direction,text,created_at")
      .eq("company_id", companyId).eq("conversation_id", contextId)
      .order("created_at", { ascending: false }).limit(9);
    // Drop the newest inbound message: it is passed separately as the question.
    history = (recent || []).slice(1).reverse()
      .map((item: Record<string, unknown>) => (item.direction === "in" ? "Cliente: " : "Atendente: ") + String(item.text || "").slice(0, 400))
      .join("\n");
  }
  const leadContext = channel === "message"
    ? { conversationId: contextId, socialUserId, publicName }
    : { commentId: contextId, socialUserId, publicName };
  let lead: { id: string; stage: string } | null = null;
  if (isAssociationIntent(sourceText)) {
    lead = await upsertAssociationLead(admin, companyId, leadContext, sourceText);
    const normalized = normalizeIntentText(sourceText);
    const requestedHuman = wantsHuman(normalized);
    const declined = isDecline(normalized);
    const positive = /\b(sim|quero|pode|gostaria|valor|quanto|plano|associ)\b/.test(normalized);
    const stage = requestedHuman ? "sales" : declined ? "closed" : positive ? "interested" : "new";
    if (!lead || !["sales", "converted"].includes(String(lead.stage))) await updateLeadStage(admin, companyId, leadContext, sourceText, stage);
  }
  const persona: Persona = {
    name: String(assistant.name || ""), personality: String(assistant.personality || ""),
    company: companyName, handoff: String(assistant.handoff_message || "Vou encaminhar você para nossa equipe."),
  };
  const { reply } = await composeReply(entries as KnowledgeEntry[], sourceText, persona, history, channel, lead?.stage);

  if (assistant.mode !== "automatic") {
    // Keep the draft in the task so the team can copy it instead of rewriting.
    await admin.from("tasks").insert({ company_id: companyId, title: `Revisar resposta da IA para ${channel === "message" ? "Direct" : "comentário"}${publicName ? " de @" + publicName : ""}: “${sourceText.slice(0, 80)}” → sugestão: ${reply.slice(0, 300)}`, source: "ai_assistant", done: false });
    return { skipped: true, reason: "supervision_required", draft: reply };
  }

  const conn = await realConnection(admin, companyId);
  if (channel === "message") {
    const { data: conversation } = await admin.from("conversations").select("*").eq("id", contextId).eq("company_id", companyId).maybeSingle();
    if (!conversation) return { skipped: true, reason: "conversation_not_found" };
    if (conversation.ai_paused_until && new Date(conversation.ai_paused_until).getTime() > Date.now()) return { skipped: true, reason: "paused_by_team" };
    const { data: inbound } = await admin.from("messages").select("created_at").eq("company_id", companyId).eq("conversation_id", contextId).eq("direction", "in").order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (!inbound || Date.now() - new Date(inbound.created_at).getTime() > 24 * 60 * 60_000) return { skipped: true, reason: "meta_window_expired" };
    const sent = await sendInstagramMessage(conn.ig_user_id, String(conversation.platform_scoped_id || ""), reply, conn.token, conn.login_flow);
    await admin.from("messages").insert({ company_id: companyId, conversation_id: contextId, direction: "out", text: reply, source: "ai", platform_message_id: String(sent.message_id || "") });
    await admin.from("conversations").update({ last_message_at: new Date().toISOString(), unread: 0 }).eq("id", contextId).eq("company_id", companyId);
  } else {
    const { data: comment } = await admin.from("comments").select("platform_comment_id").eq("id", contextId).eq("company_id", companyId).maybeSingle();
    if (!comment?.platform_comment_id) return { skipped: true, reason: "comment_not_found" };
    await replyToComment(String(comment.platform_comment_id), reply, conn.token, conn.login_flow);
    await admin.from("comments").update({ reply_text: reply, replied_at: new Date().toISOString(), reply_source: "ai", status: "replied" }).eq("id", contextId).eq("company_id", companyId);
  }
  return { sent: true, reply };
}

