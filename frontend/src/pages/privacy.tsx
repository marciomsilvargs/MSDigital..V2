// Public privacy policy page for Meta app review.\nconst sections = [
  {
    title: "1. Dados que tratamos",
    body: "O MS Studio Digital trata os dados necessários para autenticar sua conta, identificar a empresa selecionada e executar as funções solicitadas, como agendamento de Stories, leitura de métricas, gerenciamento de comentários e atendimento do Direct.",
  },
  {
    title: "2. Dados do Instagram e Facebook",
    body: "Quando você conecta uma conta profissional da Meta, o aplicativo acessa somente as permissões autorizadas no fluxo oficial da Meta. Esses dados são usados exclusivamente para executar as ações solicitadas no painel, como publicar conteúdo, receber eventos e responder mensagens ou comentários.",
  },
  {
    title: "3. Armazenamento e segurança",
    body: "Tokens de acesso são armazenados de forma protegida no ambiente de servidor. Não vendemos dados pessoais, não usamos suas mensagens para publicidade e limitamos o acesso aos dados às funções necessárias para o serviço.",
  },
  {
    title: "4. Retenção e exclusão",
    body: "Mantemos os dados enquanto a conexão ou a conta permanecer ativa, ou pelo período necessário para cumprir obrigações legais. Você pode desconectar a conta no MS Studio Digital e solicitar a exclusão dos dados pelo suporte do aplicativo.",
  },
  {
    title: "5. Serviços de terceiros",
    body: "O serviço utiliza a infraestrutura da Supabase e as APIs oficiais da Meta (Facebook e Instagram). O uso dessas plataformas também está sujeito às respectivas políticas de privacidade e termos de serviço.",
  },
  {
    title: "6. Atualizações desta política",
    body: "Podemos atualizar esta política quando houver mudanças no serviço ou nas exigências legais. A data de atualização será indicada nesta página.",
  },
];

export default function Privacy() {
  return (
    <main className="min-h-screen bg-[#10131B] px-5 py-12 text-[#F8FAFC] sm:px-8">
      <article className="mx-auto max-w-3xl rounded-2xl border border-[#282E40] bg-[#181C26] p-6 shadow-2xl sm:p-10">
        <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#C5A46D]">MS Studio Digital</p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight">Política de Privacidade</h1>
        <p className="mt-3 text-sm text-[#94A3B8]">Última atualização: 27 de novembro de 2026</p>
        <p className="mt-8 leading-7 text-[#CBD5E1]">
          Esta política explica como o MS Studio Digital trata informações quando você utiliza o painel de gestão e conecta contas profissionais do Instagram ou Facebook.
        </p>
        <div className="mt-8 space-y-7">
          {sections.map((section) => (
            <section key={section.title}>
              <h2 className="text-lg font-semibold text-[#E9D2A8]">{section.title}</h2>
              <p className="mt-2 leading-7 text-[#CBD5E1]">{section.body}</p>
            </section>
          ))}
        </div>
        <footer className="mt-10 border-t border-[#282E40] pt-5 text-sm leading-6 text-[#94A3B8]">
          Para solicitar ajuda, desconexão ou exclusão de dados, utilize o suporte disponível dentro do MS Studio Digital.
        </footer>
      </article>
    </main>
  );
}

