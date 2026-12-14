import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  CalendarClock,
  CheckCircle2,
  Clock,
  Instagram,
  MessageCircle,
  MessageSquare,
  Plus,
  Users,
  Workflow,
  Zap,
  AlertTriangle,
} from "lucide-react";
import { apiGet } from "@/lib/api";
import { requireSupabase } from "@/lib/supabase";
import { companyKey, useCompanies } from "@/lib/company-context";
import type { AutomationRun, ConnectionStatus, ReportSummary, Task } from "@/lib/types";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ConnectionBadge, LockBanner } from "@/components/connection-bits";

type HealthItem = { ok: boolean; title: string; detail: string; to: string };

function daysSince(iso: string | null | undefined) {
  if (!iso) return null;
  return Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
}

// Things that silently stop working: Meta events not arriving and Stories
// that stopped being scheduled. Shown first so the agency notices in time.
function HealthCard({ items }: { items: HealthItem[] }) {
  const problems = items.filter((item) => !item.ok);
  return (
    <Card data-testid="dashboard-health-card" className={`border bg-[#181C26] ${problems.length ? "border-[#F59E0B]/40" : "border-[#282E40]"}`}>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-semibold text-[#F8FAFC]">
          Saúde da conta {problems.length ? `· ${problems.length} ponto${problems.length > 1 ? "s" : ""} de atenção` : "· tudo certo"}
        </CardTitle>
      </CardHeader>
      <CardContent className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {items.map((item) => (
          <Link key={item.title} to={item.to} className="flex items-start gap-3 rounded-lg border border-[#282E40] bg-[#10131B] p-3 hover:border-[#C5A46D]/40">
            {item.ok
              ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#4ADE80]" />
              : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#F59E0B]" />}
            <div className="min-w-0">
              <p className="text-sm font-medium text-[#F8FAFC]">{item.title}</p>
              <p className="text-xs text-[#94A3B8]">{item.detail}</p>
            </div>
          </Link>
        ))}
      </CardContent>
    </Card>
  );
}

type Tone = "default" | "warning";

function MetricCard({ label, value, icon: Icon, testid, hint, tone = "default" }: { label: string; value: string | number | undefined; icon: typeof Instagram; testid: string; hint?: string; tone?: Tone }) {
  const empty = value === undefined || value === "—";
  const zero = value === 0 || value === "0" || value === "0 min";
  const valueColor = tone === "warning" && !zero ? "text-[#FBBF24]" : zero || empty ? "text-[#64748B]" : "text-white";
  return (
    <Card data-testid={testid} className="border-[#282E40] bg-[#181C26] shadow-none">
      <CardContent className="flex h-full flex-col gap-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[13px] font-medium text-[#94A3B8]">{label}</p>
          <Icon className={`h-4 w-4 shrink-0 ${tone === "warning" && !zero ? "text-[#FBBF24]" : "text-[#64748B]"}`} aria-hidden />
        </div>
        <p className={`font-mono text-[28px] font-semibold leading-none tracking-tight tabular-nums ${valueColor}`}>{empty ? "—" : value}</p>
        {hint && <p className="text-xs text-[#64748B]">{hint}</p>}
      </CardContent>
    </Card>
  );
}

function SectionTitle({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex items-end justify-between gap-3">
      <h2 className="text-xs font-semibold uppercase tracking-widest text-[#C5A46D]">{children}</h2>
      {action}
    </div>
  );
}

export default function Dashboard() {
  const { activeCompany, isLoading: companiesLoading } = useCompanies();
  const companyId = activeCompany?.id;

  const { data: connStatus } = useQuery({
    queryKey: companyKey(companyId, "connection"),
    queryFn: () => apiGet<ConnectionStatus>(`/companies/${companyId}/connection`),
    enabled: !!companyId,
  });
  const { data: report } = useQuery({
    queryKey: companyKey(companyId, "reports"),
    queryFn: () => apiGet<ReportSummary>(`/companies/${companyId}/reports`),
    enabled: !!companyId,
  });
  const { data: runs } = useQuery({
    queryKey: companyKey(companyId, "runs"),
    queryFn: () => apiGet<AutomationRun[]>(`/companies/${companyId}/automation-runs`),
    enabled: !!companyId,
  });
  const { data: tasks } = useQuery({
    queryKey: companyKey(companyId, "tasks"),
    queryFn: () => apiGet<Task[]>(`/companies/${companyId}/tasks`),
    enabled: !!companyId,
  });

  const { data: storyPulse } = useQuery({
    queryKey: companyKey(companyId, "story-pulse"),
    queryFn: async () => {
      const client = requireSupabase();
      const [last, next] = await Promise.all([
        client.from("stories").select("published_at").eq("company_id", companyId!).eq("status", "published")
          .order("published_at", { ascending: false }).limit(1).maybeSingle(),
        client.from("stories").select("schedule_at").eq("company_id", companyId!).eq("status", "scheduled")
          .gte("schedule_at", new Date().toISOString()).order("schedule_at").limit(1).maybeSingle(),
      ]);
      return { lastPublished: (last.data?.published_at as string | undefined) ?? null, nextScheduled: (next.data?.schedule_at as string | undefined) ?? null };
    },
    enabled: !!companyId,
  });

  if (companiesLoading) {
    return <div className="h-40 animate-pulse rounded-xl bg-[#181C26]" />;
  }

  if (!activeCompany) {
    return (
      <Card className="border-[#282E40] bg-[#181C26]">
        <CardContent className="flex flex-col items-center gap-4 p-10 text-center">
          <Users className="h-10 w-10 text-[#C5A46D]" />
          <div>
            <p className="text-lg font-semibold text-[#F8FAFC]">Nenhuma empresa cadastrada</p>
            <p className="text-sm text-[#94A3B8]">Cadastre a primeira empresa para começar a gerenciar o Instagram dos seus clientes.</p>
          </div>
          <Link to="/companies">
            <Button data-testid="dashboard-create-company-cta" className="bg-[#C5A46D] font-semibold text-[#10131B] hover:bg-[#D8B77E]">
              <Plus className="h-4 w-4" /> Cadastrar empresa
            </Button>
          </Link>
        </CardContent>
      </Card>
    );
  }

  const connection = connStatus?.connection ?? null;
  const state = connection?.state ?? "not_connected";
  const totals = report?.totals;
  const connected = state === "connected" || state === "partially_connected";
  const webhookDays = daysSince(connection?.last_webhook_at);
  const storyDays = daysSince(storyPulse?.lastPublished);
  const healthItems: HealthItem[] = connected ? [
    {
      ok: webhookDays !== null && webhookDays < 2,
      title: "Eventos da Meta",
      detail: webhookDays === null
        ? "Nenhum comentário ou Direct recebido ainda. Verifique o acesso avançado do app na Meta."
        : webhookDays === 0 ? "Recebendo normalmente (hoje)." : `Último evento há ${webhookDays} dia${webhookDays > 1 ? "s" : ""}.`,
      to: "/connection",
    },
    {
      ok: !!storyPulse?.nextScheduled || (storyDays !== null && storyDays < 2),
      title: "Stories",
      detail: storyPulse?.nextScheduled
        ? `Próximo agendado para ${new Date(storyPulse.nextScheduled).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}.`
        : storyDays === null ? "Nenhum Story publicado ainda." : `Nenhum agendado · último publicado há ${storyDays} dia${storyDays === 1 ? "" : "s"}.`,
      to: "/stories",
    },
    {
      ok: !connection?.token_expires_at || daysSince(connection.token_expires_at)! < -7,
      title: "Acesso à conta",
      detail: connection?.token_expires_at
        ? `Autorização válida até ${new Date(connection.token_expires_at).toLocaleDateString("pt-BR")}.`
        : "Sem data de expiração registrada.",
      to: "/connection",
    },
  ] : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-[#C5A46D]">Painel da agência</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#F8FAFC] md:text-3xl" data-testid="dashboard-title">
            {activeCompany.name}
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-[#94A3B8]">
            <span>{activeCompany.segment || "Sem segmento definido"}</span>
            {connected && connection && (
              <>
                <span aria-hidden className="text-[#3B4357]">•</span>
                <ConnectionBadge state={state} testid="dashboard-connection-state" />
                <span data-testid="dashboard-connection-account">@{connection.username}</span>
              </>
            )}
          </div>
        </div>
        <Link to="/connection">
          <Button
            data-testid="dashboard-connection-button"
            variant="outline"
            className="border-[#282E40] bg-[#181C26] text-[#F8FAFC] hover:border-[#C5A46D]/40 hover:bg-[#202534]"
          >
            <Instagram className="h-4 w-4 text-[#C5A46D]" /> Central de conexão
          </Button>
        </Link>
      </div>

      {connStatus && !connected && (
        <LockBanner
          testid="dashboard-lock-banner"
          onConnect={() => {
            window.location.href = "/connection?connect=1";
          }}
        />
      )}

      {healthItems.length > 0 && <HealthCard items={healthItems} />}

      {connStatus && !connected && (
        <Card data-testid="dashboard-connection-card" className="border-[#282E40] bg-[#181C26]">
          <CardContent className="flex items-center gap-3 p-4">
            <ConnectionBadge state={state} testid="dashboard-connection-state" />
            <p className="text-sm text-[#94A3B8]">Conecte a conta para habilitar publicação, Direct e comentários.</p>
          </CardContent>
        </Card>
      )}

      <section className="space-y-3" aria-labelledby="dash-atendimento">
        <SectionTitle><span id="dash-atendimento">Atendimento</span></SectionTitle>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
          <MetricCard label="Mensagens recebidas" value={totals?.messages_received} icon={MessageCircle} testid="metric-messages-received" />
          <MetricCard label="Comentários recebidos" value={totals?.comments_received} icon={MessageSquare} testid="metric-comments-received" />
          <MetricCard label="Tempo médio de resposta" value={totals ? `${totals.avg_response_minutes} min` : undefined} icon={Clock} testid="metric-avg-response" />
          <MetricCard label="Atendimentos concluídos" value={totals?.atendimentos_concluidos} icon={Users} testid="metric-attendances-done" />
          <MetricCard label="Automações executadas" value={totals?.automations_executed} icon={Zap} testid="metric-automations" />
        </div>
      </section>

      <section className="space-y-3" aria-labelledby="dash-stories">
        <SectionTitle action={<Link to="/stories" className="text-xs text-[#94A3B8] hover:text-[#C5A46D]">Abrir estúdio →</Link>}>
          <span id="dash-stories">Stories</span>
        </SectionTitle>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          <MetricCard label="Publicados" value={totals?.stories_published} icon={CheckCircle2} testid="metric-stories-published" />
          <MetricCard label="Agendados" value={totals?.stories_scheduled} icon={CalendarClock} testid="metric-stories-scheduled" />
          <MetricCard label="Falhas de publicação" value={totals?.stories_failed} icon={AlertTriangle} testid="metric-publish-failures" tone="warning" />
        </div>
      </section>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 md:gap-6">
        <Card data-testid="dashboard-runs-card" className="border-[#282E40] bg-[#181C26]">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-semibold text-[#F8FAFC]">
              Atividade recente das automações
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {(runs ?? []).slice(0, 5).map((run) => (
              <div key={run.id} className="flex items-start gap-3 rounded-lg border border-[#282E40] bg-[#10131B] p-3" data-testid="dashboard-run-item">
                <span
                  className={
                    run.result === "executed"
                      ? "mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#142A20] text-[#4ADE80]"
                      : run.result === "blocked"
                        ? "mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#2A1D17] text-[#FBBF24]"
                        : "mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#222538] text-[#818CF8]"
                  }
                >
                  {run.result === "executed" ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Zap className="h-3.5 w-3.5" />}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-[#F8FAFC]">{run.automation_name}</p>
                  <p className="truncate text-xs text-[#94A3B8]">{run.detail || run.result}</p>
                </div>
              </div>
            ))}
            {runs && runs.length === 0 && (
              <p className="text-sm text-[#94A3B8]">Nenhuma automação executada ainda.</p>
            )}
          </CardContent>
        </Card>

        <Card data-testid="dashboard-tasks-card" className="border-[#282E40] bg-[#181C26]">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-semibold text-[#F8FAFC]">
              Tarefas internas
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {(tasks ?? []).slice(0, 5).map((task) => (
              <div key={task.id} className="flex items-start gap-3 rounded-lg border border-[#282E40] bg-[#10131B] p-3" data-testid="dashboard-task-item">
                <CheckCircle2 className={`mt-0.5 h-4 w-4 shrink-0 ${task.done ? "text-[#4ADE80]" : "text-[#94A3B8]"}`} />
                <p className="text-sm text-[#F8FAFC]">{task.title}</p>
              </div>
            ))}
            {tasks && tasks.length === 0 && (
              <p className="text-sm text-[#94A3B8]">Nenhuma tarefa pendente.</p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
