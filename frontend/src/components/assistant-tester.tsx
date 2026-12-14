import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Loader2, RotateCcw, Send, Sparkles } from "lucide-react";
import { apiPost, ApiError } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

type Source = "template" | "ai" | "empty" | "handoff";
type Turn = { role: "client" | "assistant"; text: string; source?: Source };
type Preview = { reply: string; source: Source };

const EXAMPLES = ["Quais os valores da associação?", "Que horas vocês abrem no sábado?", "Quero falar com uma pessoa"];

// Simulated conversation against the draft knowledge base: nothing is sent to
// Instagram, so the team can check answers before publishing a version.
export default function AssistantTester({ companyId, versionId, versionLabel }: { companyId: string; versionId: string; versionLabel: string }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [question, setQuestion] = useState("");
  const [channel, setChannel] = useState<"message" | "comment">("message");
  const endRef = useRef<HTMLDivElement>(null);

  const ask = useMutation({
    mutationFn: (text: string) => apiPost<Preview>(`/companies/${companyId}/assistant/preview`, {
      version_id: versionId,
      question: text,
      channel,
      history: turns.slice(-8).map((turn) => (turn.role === "client" ? "Cliente: " : "Atendente: ") + turn.text).join("\n"),
    }),
    onMutate: (text) => {
      setTurns((current) => [...current, { role: "client", text }]);
      setQuestion("");
    },
    onSuccess: (data) => {
      setTurns((current) => [...current, {
        role: "assistant",
        text: data.source === "empty" ? "A base deste rascunho está vazia. Adicione conhecimentos para testar." : data.reply,
        source: data.source,
      }]);
      requestAnimationFrame(() => endRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
    },
    onError: (error) => {
      const message = error instanceof ApiError ? error.message : "Não foi possível gerar a resposta.";
      setTurns((current) => [...current, { role: "assistant", text: `⚠️ ${message}` }]);
    },
  });

  function submit(text = question) {
    const value = text.trim();
    if (!value || ask.isPending) return;
    ask.mutate(value);
  }

  return (
    <Card className="space-y-4 border-[#282E40] bg-[#181C26] p-5" data-testid="assistant-tester">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <Sparkles className="h-5 w-5 text-[#C5A46D]" />
          <div>
            <h2 className="font-semibold text-[#F8FAFC]">Testar o assistente</h2>
            <p className="text-xs text-[#94A3B8]">Usa o {versionLabel}. Nada é enviado ao Instagram.</p>
          </div>
        </div>
        {turns.length > 0 && (
          <Button size="sm" variant="ghost" onClick={() => setTurns([])} className="h-8 text-xs text-[#94A3B8] hover:text-[#F8FAFC]">
            <RotateCcw className="h-3.5 w-3.5" /> Limpar
          </Button>
        )}
      </div>

      <div className="flex w-fit rounded-md border border-[#282E40] bg-[#10131B] p-0.5" role="radiogroup" aria-label="Simular como">
        {([["message", "Direct"], ["comment", "Comentário"]] as const).map(([value, label]) => (
          <button key={value} type="button" role="radio" aria-checked={channel === value} onClick={() => { setChannel(value); setTurns([]); }}
            className={cn("rounded px-3 py-1 text-xs transition-colors", channel === value ? "bg-[#202534] text-[#F8FAFC]" : "text-[#94A3B8] hover:text-[#F8FAFC]")}>
            {label}
          </button>
        ))}
      </div>

      <div className="max-h-96 min-h-32 space-y-2 overflow-y-auto rounded-lg border border-[#282E40] bg-[#10131B] p-3">
        {turns.length === 0 && (
          <div className="space-y-2 py-2">
            <p className="text-xs text-[#94A3B8]">Pergunte como um cliente perguntaria. Exemplos:</p>
            <div className="flex flex-wrap gap-2">
              {EXAMPLES.map((example) => (
                <button key={example} type="button" onClick={() => submit(example)}
                  className="rounded-full border border-[#282E40] px-3 py-1 text-xs text-[#E9D2A8] transition-colors hover:border-[#C5A46D]/50">
                  {example}
                </button>
              ))}
            </div>
          </div>
        )}
        {turns.map((turn, index) => (
          <div key={index} className={cn("flex", turn.role === "client" ? "justify-end" : "justify-start")}>
            <div className={cn("max-w-[85%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-sm",
              turn.role === "client" ? "rounded-br-sm bg-[#C5A46D] text-[#10131B]" : "rounded-bl-sm bg-[#202534] text-[#F8FAFC]")}>
              {turn.text}
              {turn.source && turn.source !== "empty" && (
                <span className="mt-1 block text-[10px] uppercase tracking-wider text-[#94A3B8]">
                  {turn.source === "template" ? "resposta pronta (reserva)" : turn.source === "handoff" ? "transferência para a equipe" : "gerada pela IA"}
                </span>
              )}
            </div>
          </div>
        ))}
        {ask.isPending && (
          <div className="flex items-center gap-2 text-xs text-[#94A3B8]"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Gerando resposta…</div>
        )}
        <div ref={endRef} />
      </div>

      <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); submit(); }}>
        <Input value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="Digite a mensagem do cliente…"
          aria-label="Mensagem de teste" className="border-[#282E40] bg-[#10131B] text-[#F8FAFC]" />
        <Button type="submit" disabled={!question.trim() || ask.isPending} aria-label="Enviar pergunta de teste"
          className="bg-[#C5A46D] text-[#10131B] hover:bg-[#D8B77E]">
          <Send className="h-4 w-4" />
        </Button>
      </form>
    </Card>
  );
}
