import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { AlertTriangle, Check, FileText, Globe, Instagram, Loader2, MessageCircleQuestion, Wand2 } from "lucide-react";
import { toast } from "sonner";
import { apiPost, ApiError } from "@/lib/api";
import type { KnowledgeEntryKind } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

export type DraftEntry = { kind: KnowledgeEntryKind; title: string; content: string; needs_review: boolean };
type Mode = "instagram" | "site" | "text" | "faq";

const MODES: Array<{ value: Mode; label: string; icon: typeof Instagram; hint: string }> = [
  { value: "instagram", label: "Do Instagram", icon: Instagram, hint: "Lê a bio e as legendas dos posts recentes da conta conectada." },
  { value: "site", label: "De um site", icon: Globe, hint: "Lê o texto de uma página (site da empresa, página de preços, Linktree)." },
  { value: "text", label: "De um texto", icon: FileText, hint: "Cole tabela de preços, regulamento, cardápio, conversa de WhatsApp…" },
  { value: "faq", label: "Perguntas frequentes", icon: MessageCircleQuestion, hint: "Cria as perguntas que clientes costumam fazer, respondidas com a base atual." },
];

export const KIND_LABELS: Record<string, string> = {
  institutional: "Institucional", hours: "Horários", service: "Serviço", course: "Curso",
  event: "Evento", price: "Preço", promotion: "Promoção", faq: "Pergunta frequente",
};

function errorMessage(error: unknown) {
  if (error instanceof ApiError) {
    const detail = (error.body as { detail?: string } | null)?.detail;
    return typeof detail === "string" ? detail : error.message;
  }
  return "Não foi possível gerar agora.";
}

// The AI drafts entries from a source; the team picks which ones go into the
// draft version. Nothing reaches customers until "Publicar versão".
export default function KnowledgeGenerator({ companyId, versionId, onAdd }: {
  companyId: string;
  versionId: string;
  onAdd: (entries: DraftEntry[]) => Promise<void>;
}) {
  const [mode, setMode] = useState<Mode>("instagram");
  const [url, setUrl] = useState("");
  const [text, setText] = useState("");
  const [drafts, setDrafts] = useState<DraftEntry[]>([]);
  const [selected, setSelected] = useState<number[]>([]);
  const [adding, setAdding] = useState(false);

  const generate = useMutation({
    mutationFn: () => apiPost<{ entries: DraftEntry[] }>(`/companies/${companyId}/assistant/generate`, { mode, url, text, version_id: versionId }),
    onSuccess: (data) => {
      setDrafts(data.entries);
      setSelected(data.entries.map((_, index) => index));
      if (!data.entries.length) toast.info("A IA não encontrou informações novas nessa fonte.");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const canGenerate = !generate.isPending && (mode === "instagram" || mode === "faq" || (mode === "site" && url.trim()) || (mode === "text" && text.trim().length >= 20));
  const current = MODES.find((item) => item.value === mode)!;

  async function addSelected() {
    const chosen = drafts.filter((_, index) => selected.includes(index));
    if (!chosen.length) return;
    setAdding(true);
    try {
      await onAdd(chosen);
      setDrafts((list) => list.filter((_, index) => !selected.includes(index)));
      setSelected([]);
      toast.success(`${chosen.length} conhecimento${chosen.length > 1 ? "s adicionados" : " adicionado"} ao rascunho.`);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setAdding(false);
    }
  }

  const updateDraft = (index: number, values: Partial<DraftEntry>) =>
    setDrafts((list) => list.map((item, position) => (position === index ? { ...item, ...values } : item)));

  return (
    <div className="space-y-3 rounded-lg border border-[#C5A46D]/30 bg-[#1A1712] p-4" data-testid="knowledge-generator">
      <div className="flex items-center gap-2">
        <Wand2 className="h-4 w-4 text-[#C5A46D]" />
        <p className="text-sm font-semibold text-[#F8FAFC]">Gerar com IA</p>
      </div>

      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Fonte">
        {MODES.map((item) => (
          <button key={item.value} type="button" role="tab" aria-selected={mode === item.value} onClick={() => setMode(item.value)}
            className={cn("flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs transition-colors",
              mode === item.value ? "border-[#C5A46D] bg-[#2A2317] text-[#E9D2A8]" : "border-[#282E40] text-[#94A3B8] hover:text-[#F8FAFC]")}>
            <item.icon className="h-3.5 w-3.5" /> {item.label}
          </button>
        ))}
      </div>
      <p className="text-xs text-[#94A3B8]">{current.hint}</p>

      {mode === "site" && (
        <Input value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://www.seusite.com.br/precos" aria-label="Endereço do site"
          className="border-[#282E40] bg-[#10131B] text-[#F8FAFC]" />
      )}
      {mode === "text" && (
        <Textarea value={text} onChange={(event) => setText(event.target.value)} placeholder="Cole aqui o texto com as informações da empresa…" aria-label="Texto de origem"
          className="min-h-32 border-[#282E40] bg-[#10131B] text-[#F8FAFC]" />
      )}

      <Button onClick={() => generate.mutate()} disabled={!canGenerate} className="w-full bg-[#C5A46D] font-semibold text-[#10131B] hover:bg-[#D8B77E]">
        {generate.isPending ? <><Loader2 className="h-4 w-4 animate-spin" /> Lendo e organizando… (até 1 min)</> : <><Wand2 className="h-4 w-4" /> Gerar sugestões</>}
      </Button>

      {drafts.length > 0 && (
        <div className="space-y-2 pt-1">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-[#94A3B8]">{drafts.length} sugestões · revise e edite antes de adicionar</p>
            <button type="button" className="text-xs text-[#C5A46D] hover:underline"
              onClick={() => setSelected(selected.length === drafts.length ? [] : drafts.map((_, index) => index))}>
              {selected.length === drafts.length ? "Desmarcar todas" : "Marcar todas"}
            </button>
          </div>
          {drafts.map((draft, index) => (
            <div key={index} className={cn("rounded-lg border bg-[#10131B] p-3", selected.includes(index) ? "border-[#C5A46D]/40" : "border-[#282E40] opacity-70")}>
              <div className="flex items-start gap-2">
                <input type="checkbox" checked={selected.includes(index)} aria-label={`Selecionar ${draft.title}`} className="mt-1 h-4 w-4 accent-[#C5A46D]"
                  onChange={(event) => setSelected((list) => (event.target.checked ? [...list, index] : list.filter((item) => item !== index)))} />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge className="border border-[#C5A46D]/30 bg-[#2A2317] text-[#E9D2A8]">{KIND_LABELS[draft.kind] ?? draft.kind}</Badge>
                    {draft.needs_review && (
                      <Badge className="border border-[#F59E0B]/40 bg-[#2A1D17] text-[#FBBF24]"><AlertTriangle className="mr-1 h-3 w-3" />Confirmar</Badge>
                    )}
                  </div>
                  <Input value={draft.title} onChange={(event) => updateDraft(index, { title: event.target.value })} aria-label="Título sugerido"
                    className="h-8 border-[#282E40] bg-[#181C26] text-sm font-semibold text-[#F8FAFC]" />
                  <Textarea value={draft.content} onChange={(event) => updateDraft(index, { content: event.target.value })} aria-label="Conteúdo sugerido"
                    className="min-h-20 border-[#282E40] bg-[#181C26] text-sm text-[#CBD5E1]" />
                </div>
              </div>
            </div>
          ))}
          <Button onClick={addSelected} disabled={!selected.length || adding} className="w-full bg-[#202534] text-[#F8FAFC] hover:bg-[#2A3144]">
            {adding ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Adicionar {selected.length} ao rascunho
          </Button>
        </div>
      )}
    </div>
  );
}
