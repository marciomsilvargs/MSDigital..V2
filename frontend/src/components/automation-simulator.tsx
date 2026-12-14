import { useMemo, useState } from "react";
import { FlaskConical } from "lucide-react";
import type { Automation, FlowNode } from "@/lib/types";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

// Same normalization the server uses (supabase/functions/_shared/leads.ts),
// so the simulation matches what really happens when a message arrives.
const normalize = (value: unknown) => String(value || "")
  .normalize("NFD").replace(/[̀-ͯ]/g, "").toLocaleLowerCase("pt-BR")
  .replace(/[^a-z0-9]+/g, " ").trim();
const keywords = (value: unknown) => (Array.isArray(value) ? value : String(value || "").split(","))
  .map((item) => normalize(item)).filter(Boolean);

const ACTION_LABELS: Record<string, string> = {
  reply_comment: "responde o comentário",
  send_message: "envia mensagem no Direct",
  apply_tag: "aplica etiqueta",
  create_task: "cria tarefa interna",
  assign: "atribui atendente",
  end: "encerra o fluxo",
};

type Channel = "comment_received" | "message_received";
type Outcome = { automation: Automation; fires: boolean; reason: string; actions: string[] };

function simulate(automation: Automation, channel: Channel, text: string): Outcome {
  const nodes: FlowNode[] = Array.isArray(automation.nodes) ? automation.nodes : [];
  const actions = nodes.filter((node) => node.data?.kind === "action").map((node) => {
    const label = ACTION_LABELS[node.data.subtype] ?? node.data.label ?? node.data.subtype;
    return node.data.subtype === "apply_tag" && node.data.tag ? `${label} “${node.data.tag}”` : label;
  });
  if (!automation.enabled) return { automation, fires: false, reason: "Automação desativada.", actions };
  const trigger = nodes.find((node) => node.data?.kind === "trigger" && node.data.subtype === channel);
  if (!trigger) {
    return { automation, fires: false, reason: channel === "comment_received" ? "Não escuta comentários." : "Não escuta mensagens do Direct.", actions };
  }
  const normalized = normalize(text);
  const triggerWords = keywords(trigger.data.keyword);
  if (channel === "comment_received" && !triggerWords.length) {
    return { automation, fires: false, reason: "Gatilho de comentário sem palavras-chave.", actions };
  }
  if (triggerWords.length && !triggerWords.some((word) => normalized.includes(word))) {
    const sample = triggerWords.slice(0, 4).join(", ") + (triggerWords.length > 4 ? "…" : "");
    return { automation, fires: false, reason: `Nenhuma palavra-chave encontrada (${sample}).`, actions };
  }
  for (const node of nodes.filter((candidate) => candidate.data?.kind === "condition")) {
    if (node.data.subtype === "keyword") {
      const words = keywords(node.data.keyword);
      if (words.length && !words.some((word) => normalized.includes(word))) {
        return { automation, fires: false, reason: "Condição de palavra-chave não atendida.", actions };
      }
    }
    if (node.data.subtype === "business_hours") {
      const hour = new Date().getHours();
      if (hour < 9 || hour >= 18) return { automation, fires: false, reason: "Fora do horário comercial (09h–18h) agora.", actions };
    }
  }
  return { automation, fires: true, reason: "Dispara.", actions };
}

export default function AutomationSimulator({ automations }: { automations: Automation[] }) {
  const [channel, setChannel] = useState<Channel>("comment_received");
  const [text, setText] = useState("");
  const outcomes = useMemo(
    () => (text.trim() ? automations.map((automation) => simulate(automation, channel, text)) : []),
    [automations, channel, text],
  );
  const firing = outcomes.filter((outcome) => outcome.fires);

  return (
    <div className="rounded-xl border border-[#282E40] bg-[#181C26] p-5" data-testid="automation-simulator">
      <div className="flex items-center gap-2">
        <FlaskConical className="h-4 w-4 text-[#C5A46D]" />
        <p className="text-sm font-semibold text-[#F8FAFC]">Simular uma mensagem</p>
      </div>
      <p className="mt-1 text-xs text-[#94A3B8]">Veja quais automações disparariam. Nada é enviado.</p>
      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <div className="flex shrink-0 rounded-md border border-[#282E40] bg-[#10131B] p-0.5" role="radiogroup" aria-label="Canal">
          {([["comment_received", "Comentário"], ["message_received", "Direct"]] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={channel === value}
              onClick={() => setChannel(value)}
              className={cn("rounded px-3 py-1.5 text-xs transition-colors", channel === value ? "bg-[#202534] text-[#F8FAFC]" : "text-[#94A3B8] hover:text-[#F8FAFC]")}
            >
              {label}
            </button>
          ))}
        </div>
        <Input
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="Ex.: quero saber os valores"
          aria-label="Texto para simular"
          className="border-[#282E40] bg-[#10131B] text-[#F8FAFC]"
        />
      </div>
      {text.trim() && (
        <div className="mt-3 space-y-2">
          {outcomes.length === 0 && <p className="text-xs text-[#94A3B8]">Nenhuma automação criada ainda.</p>}
          {outcomes.map((outcome) => (
            <div
              key={outcome.automation.id}
              className={cn("rounded-lg border p-3 text-sm", outcome.fires ? "border-[#4ADE80]/30 bg-[#142A20]/40" : "border-[#282E40] bg-[#10131B]")}
            >
              <p className="font-medium text-[#F8FAFC]">{outcome.automation.name}</p>
              <p className={cn("text-xs", outcome.fires ? "text-[#86EFAC]" : "text-[#94A3B8]")}>
                {outcome.fires ? `Dispara → ${outcome.actions.join(", ") || "sem ações configuradas"}` : outcome.reason}
              </p>
            </div>
          ))}
          <p className="text-xs text-[#94A3B8]">
            {firing.length
              ? "O Assistente IA não responde de novo quando uma automação já respondeu."
              : "Nenhuma automação dispara. Se o Assistente IA estiver ativo, ele responde."}
          </p>
        </div>
      )}
    </div>
  );
}
