import { previewAiReply } from "../_shared/ai.ts";
import { handleError, json, preflight, requireMember } from "../_shared/http.ts";

// "Testar o assistente": returns what the assistant would answer, without
// sending anything to Instagram.
Deno.serve(async (req) => {
  const options = preflight(req);
  if (options) return options;
  try {
    const body = await req.json();
    const companyId = String(body.company_id || "");
    const versionId = String(body.version_id || "");
    const question = String(body.question || "").trim().slice(0, 1000);
    const history = String(body.history || "").slice(0, 4000);
    if (!question) return json({ detail: "Digite uma pergunta para testar." }, 400);
    const { admin } = await requireMember(req, companyId);
    const channel = body.channel === "comment" ? "comment" : "message";
    return json(await previewAiReply(admin, companyId, versionId, question, history, channel));
  } catch (error) { return handleError(error); }
});
