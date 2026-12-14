import { clients, json } from "../_shared/http.ts";
import { runAutomations } from "../_shared/automation.ts";
import { runAiAssistant } from "../_shared/ai.ts";

function equalBytes(left: Uint8Array, right: Uint8Array) {
  if (left.length !== right.length) return false;
  let mismatch = 0;
  for (let i = 0; i < left.length; i++) mismatch |= left[i] ^ right[i];
  return mismatch === 0;
}

async function verifySignature(raw: Uint8Array, header: string | null) {
  if (!header?.startsWith("sha256=")) return false;
  const received = Uint8Array.from((header.slice(7).match(/.{1,2}/g) || []).map((part) => Number.parseInt(part, 16)));
  for (const secret of [Deno.env.get("META_APP_SECRET"), Deno.env.get("INSTAGRAM_APP_SECRET")].filter(Boolean) as string[]) {
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const expected = new Uint8Array(await crypto.subtle.sign("HMAC", key, raw));
    if (equalBytes(expected, received)) return true;
  }
  return false;
}


type Admin = ReturnType<typeof clients>["admin"];

// Records every AI attempt in automation_runs so the dashboard's "Atividade
// recente" shows replies and, above all, failures (missing key, expired
// window, Meta errors) instead of failing silently in the function logs.
async function logAiRun(admin: Admin, companyId: string, trigger: string, text: string, result: string, detail: string) {
  const { error } = await admin.from("automation_runs").insert({
    company_id: companyId, automation_id: null, automation_name: "Assistente IA", trigger,
    matched_text: text.slice(0, 200), source: "real", result, detail: detail.slice(0, 500),
  });
  if (error) console.error("Could not log AI run", error);
}

// Automations and the AI assistant both react to the same event. When an
// automation already answered, the AI must stay quiet or the customer gets
// two replies to one message.
async function alreadyAnswered(admin: Admin, companyId: string, channel: "message" | "comment", id: string, since?: string) {
  if (channel === "comment") {
    const { data } = await admin.from("comments").select("status,reply_text").eq("id", id).eq("company_id", companyId).maybeSingle();
    return Boolean(data?.reply_text) || data?.status === "replied";
  }
  let query = admin.from("messages").select("id").eq("company_id", companyId).eq("conversation_id", id).eq("direction", "out");
  if (since) query = query.gte("created_at", since);
  const { data } = await query.limit(1);
  return Boolean(data?.length);
}

async function replyWithAi(admin: Admin, companyId: string, channel: "message" | "comment", text: string, id: string, sender: string, name: string, since?: string) {
  const trigger = channel === "message" ? "message_received" : "comment_received";
  try {
    if (await alreadyAnswered(admin, companyId, channel, id, since)) return;
    const outcome: Record<string, any> = await runAiAssistant(admin, companyId, channel, text, id, sender, name);
    if (outcome?.sent) await logAiRun(admin, companyId, trigger, text, "executed", `Resposta automática enviada: “${String(outcome.reply || "").slice(0, 120)}”`);
    else if (outcome?.reason === "supervision_required") await logAiRun(admin, companyId, trigger, text, "ended", "Modo supervisionado: sugestão criada em Tarefas internas.");
    else if (outcome?.reason === "paused_by_team") await logAiRun(admin, companyId, trigger, text, "ended", "IA pausada nesta conversa: atendimento com a equipe.");
    else if (outcome?.reason && outcome.reason !== "assistant_disabled") await logAiRun(admin, companyId, trigger, text, "blocked", `IA não respondeu: ${outcome.reason}`);
  } catch (error) {
    console.error(`AI assistant ${channel} reply failed`, error);
    await logAiRun(admin, companyId, trigger, text, "blocked", `Falha na resposta da IA: ${error instanceof Error ? error.message : "erro desconhecido"}`);
  }
}

async function findCompanyForEntry(admin: ReturnType<typeof clients>["admin"], accountId: string) {
  const { data: byIg } = await admin.from("connections").select("company_id,ig_user_id,login_flow,source").eq("ig_user_id", accountId).eq("source", "real").maybeSingle();
  if (byIg) return byIg;
  const { data: secret } = await admin.from("connection_secrets").select("company_id,page_id").eq("page_id", accountId).maybeSingle();
  if (!secret) return null;
  const { data: byPage } = await admin.from("connections").select("company_id,ig_user_id,login_flow,source").eq("company_id", secret.company_id).eq("source", "real").maybeSingle();
  return byPage || null;
}

async function saveInboundMessage(admin: ReturnType<typeof clients>["admin"], companyId: string, entryId: string, fromId: string, text: string, messageId: string) {
  if (messageId) {
    const { data: existing } = await admin.from("messages").select("id").eq("company_id", companyId).eq("platform_message_id", messageId).maybeSingle();
    if (existing) return null;
  }
  let { data: conversation } = await admin.from("conversations").select("*").eq("company_id", companyId).eq("platform_scoped_id", fromId).maybeSingle();
  if (!conversation) {
    const { data, error } = await admin.from("conversations").insert({
      company_id: companyId, platform_scoped_id: fromId, contact_name: `Contato ${fromId.slice(0, 8)}`,
      contact_username: `@${fromId}`, status: "open", assignee: "", tags: [], notes: [], unread: 0,
      last_message_at: new Date().toISOString(),
    }).select("*").single();
    if (error?.code === "23505") {
      ({ data: conversation } = await admin.from("conversations").select("*").eq("company_id", companyId).eq("platform_scoped_id", fromId).single());
    } else if (error) throw error;
    else conversation = data;
  }
  if (!conversation) return null;
  const { data: message, error } = await admin.from("messages").insert({
    company_id: companyId, conversation_id: conversation.id, direction: "in", text, source: "real", platform_message_id: messageId || "",
  }).select("*").single();
  if (error?.code === "23505") return null;
  if (error) throw error;
  const { error: updateError } = await admin.from("conversations").update({ last_message_at: message.created_at, unread: Number(conversation.unread || 0) + 1 }).eq("id", conversation.id).eq("company_id", companyId);
  if (updateError) throw updateError;
  return { conversationId: conversation.id, message };
}

// Diagnostic trail of every delivery (no message text). Never blocks the webhook.
async function recordDelivery(raw: Uint8Array, signatureOk: boolean) {
  try {
    const { admin } = clients();
    let body: Record<string, any> = {};
    try { body = JSON.parse(new TextDecoder().decode(raw)); } catch { /* keep empty */ }
    const entries: Record<string, any>[] = Array.isArray(body.entry) ? body.entry : [];
    const entryIds = entries.map((entry) => String(entry.id || "")).filter(Boolean);
    const fields = [...new Set(entries.flatMap((entry) => [
      ...(entry.changes || []).map((change: Record<string, any>) => String(change.field || "")),
      ...((entry.messaging || []).length ? ["messaging"] : []),
    ]).filter(Boolean))];
    let companyId: string | null = null;
    if (signatureOk && entryIds[0]) companyId = (await findCompanyForEntry(admin, entryIds[0]))?.company_id ?? null;
    await admin.from("webhook_deliveries").insert({
      signature_ok: signatureOk, object: String(body.object || ""), entry_ids: entryIds, fields, company_id: companyId,
    });
  } catch (error) { console.error("Could not record webhook delivery", error); }
}

Deno.serve(async (req) => {
  if (req.method === "GET") {
    const url = new URL(req.url);
    const mode = url.searchParams.get("hub.mode") || url.searchParams.get("hub_mode");
    const token = url.searchParams.get("hub.verify_token") || url.searchParams.get("hub_verify_token") || "";
    const challenge = url.searchParams.get("hub.challenge") || url.searchParams.get("hub_challenge") || "";
    const expected = Deno.env.get("META_WEBHOOK_VERIFY_TOKEN") || "";
    if (mode === "subscribe" && expected && token === expected) return new Response(challenge, { status: 200, headers: { "content-type": "text/plain" } });
    return json({ detail: "Verificação de webhook falhou." }, 403);
  }
  if (req.method !== "POST") return json({ detail: "Método não permitido." }, 405);
  const raw = new Uint8Array(await req.arrayBuffer());
  const signatureOk = await verifySignature(raw, req.headers.get("x-hub-signature-256"));
  await recordDelivery(raw, signatureOk);
  if (!signatureOk) {
    // Most common cause: the app secret saved in Supabase is not the one of
    // the Meta app that sends the webhook (Instagram app secret vs Facebook app secret).
    console.warn("Instagram webhook rejected: invalid signature");
    return json({ detail: "Assinatura de webhook inválida." }, 403);
  }
  let payload: Record<string, any>;
  try { payload = JSON.parse(new TextDecoder().decode(raw)); }
  catch { return json({ detail: "Payload inválido." }, 400); }
  const { admin } = clients();
  console.log("Instagram webhook received", JSON.stringify((payload.entry || []).map((e: Record<string, any>) => ({ id: e.id, messaging: (e.messaging || []).length, changes: (e.changes || []).map((c: Record<string, any>) => c.field) }))));
  const digest = await crypto.subtle.digest("SHA-256", raw);
  const eventId = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  const { error: dedupeError } = await admin.from("webhook_events").insert({ event_id: eventId });
  if (dedupeError?.code === "23505") return json({ ok: true, dedup: true });
  if (dedupeError) return json({ detail: "Não foi possível registrar o evento." }, 500);

  try {
    for (const entry of payload.entry || []) {
      const account = await findCompanyForEntry(admin, String(entry.id || ""));
      if (!account) { console.warn("Webhook for unknown account", String(entry.id || ""), Object.keys(entry)); continue; }
      const companyId = account.company_id;
      // Proof that Meta is really delivering events for this account; the
      // connection screen and dashboard use it instead of trusting "assinado".
      await admin.from("connections").update({ last_webhook_at: new Date().toISOString() }).eq("company_id", companyId);
      for (const event of entry.messaging || []) {
        if (event.message?.is_echo) continue;
        const text = String(event.message?.text || "").trim();
        const sender = String(event.sender?.id || "");
        if (!text || !sender || sender === String(account.ig_user_id)) continue;
        const saved = await saveInboundMessage(admin, companyId, String(entry.id), sender, text, String(event.message?.mid || ""));
        if (saved) {
          await runAutomations(admin, companyId, "message_received", text, {
            conversationId: saved.conversationId, socialUserId: sender, publicName: String(event.sender?.username || ""),
          }, "real");
          await replyWithAi(admin, companyId, "message", text, saved.conversationId, sender, String(event.sender?.username || ""), saved.message.created_at);
        }
      }
      for (const change of entry.changes || []) {
        // Instagram webhooks deliver Direct messages as a `messages` change
        // (sender/recipient/message live under `change.value`), while older
        // Messenger-style payloads use `entry.messaging`. Support both shapes.
        if (change.field === "messages") {
          const value = change.value || {};
          const text = String(value.message?.text || value.text || "").trim();
          const sender = String(value.sender?.id || value.sender || "");
          const messageId = String(value.message?.mid || value.mid || "");
          const isEcho = Boolean(value.message?.is_echo || value.is_echo || value.is_self);
          if (!text || !sender || sender === String(account.ig_user_id) || isEcho) continue;
          const saved = await saveInboundMessage(admin, companyId, String(entry.id), sender, text, messageId);
          if (saved) {
            await runAutomations(admin, companyId, "message_received", text, {
              conversationId: saved.conversationId, socialUserId: sender,
              publicName: String(value.sender?.username || value.sender?.name || ""),
            }, "real");
            await replyWithAi(admin, companyId, "message", text, saved.conversationId, sender,
              String(value.sender?.username || value.sender?.name || ""), saved.message.created_at);
          }
          continue;
        }
        if (change.field !== "comments" && !(change.field === "feed" && change.value?.item === "comment")) continue;
        const value = change.value || {};
        const platformId = String(value.id || value.comment_id || "");
        const text = String(value.text || "").trim();
        if (!platformId || !text) continue;
        // Our own replies come back as comment events; never answer ourselves.
        if (String(value.from?.id || "") === String(account.ig_user_id)) continue;
        const { data: existing } = await admin.from("comments").select("id").eq("company_id", companyId).eq("platform_comment_id", platformId).maybeSingle();
        if (existing) continue;
        const { data: comment, error } = await admin.from("comments").insert({
          company_id: companyId, platform_comment_id: platformId, post_id: String(value.media?.id || ""),
          post_caption: "", author: String(value.from?.username || value.from?.id || "@desconhecido"),
          author_platform_id: String(value.from?.id || ""),
          text, status: "new", source: "real",
        }).select("*").single();
        if (error?.code === "23505") continue;
        if (error) throw error;
        await runAutomations(admin, companyId, "comment_received", text, {
          commentId: comment.id, socialUserId: String(value.from?.id || ""), publicName: String(value.from?.username || ""),
        }, "real");
        await replyWithAi(admin, companyId, "comment", text, comment.id, String(value.from?.id || ""), String(value.from?.username || ""));
      }
    }
    return json({ ok: true });
  } catch (error) {
    console.error("Instagram webhook processing failed", error);
    // Meta retries non-2xx deliveries; the event fingerprint is removed so retry can process it.
    await admin.from("webhook_events").delete().eq("event_id", eventId);
    return json({ detail: "Falha processando o webhook." }, 500);
  }
});


