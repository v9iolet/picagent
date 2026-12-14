import { useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Plus } from "lucide-react";
import { PRODUCT_CARD_REQUIRED_FIELDS } from "@picagent/shared/product-card";
import { productOnboardingApi, type ApiProductOnboardingAttachment, type ApiProductOnboardingSession } from "../../api/client";
import { AppShell } from "../../components/AppShell";
import { BrandLogo } from "../../components/BrandLogo";
import { Button } from "../../components/shadcn/button";
import { Badge } from "../../components/shadcn/badge";
import { Card } from "../../components/shadcn/card";
import { useDraftScope } from "../../context/DraftBoundary";
import { queryKeys } from "../../lib/query";
import { Icon, ModelSettingsMessage } from "../../pages/shared";
import { ProductCardEditorForm } from "../products/ProductCardEditorForm";
import { ProductLinks } from "../products/ProductLinks";
import { refreshProducts } from "../products/product-queries";
import { OnboardingComposer } from "./OnboardingComposer";
import { formatShortDateTime } from "./onboarding-attachments";
import { useHomeDraft } from "./useHomeDraft";
import { useSessionDraft } from "./useSessionDraft";

interface ParsedAssistantBlocks {
  intro: string[];
  numberedItems: Array<{ label: string; detail: string }>;
  outro: string[];
}

function parseAssistantContent(content: string): ParsedAssistantBlocks | null {
  const lines = content.split("\n");
  const intro: string[] = [];
  const numberedItems: Array<{ label: string; detail: string }> = [];
  const outro: string[] = [];
  let state: "intro" | "list" | "outro" = "intro";

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    const match = trimmed.match(/^\d+[.、]\s+(.+)$/);
    if (match && state !== "outro") {
      state = "list";
      const body = match[1];
      const colonIdx = body.search(/[：:]/);
      if (colonIdx > 0 && colonIdx <= 24) {
        numberedItems.push({
          label: body.slice(0, colonIdx),
          detail: body.slice(colonIdx),
        });
      } else {
        numberedItems.push({ label: "", detail: body });
      }
    } else if (state === "intro") {
      if (trimmed) intro.push(trimmed);
    } else {
      if (trimmed) {
        state = "outro";
        outro.push(trimmed);
      }
    }
  }

  if (numberedItems.length === 0) return null;
  return { intro, numberedItems, outro };
}

function Messages({ session, sending }: { session: ApiProductOnboardingSession; sending: boolean }) {
  const [expandedTxtIds, setExpandedTxtIds] = useState<Record<string, boolean>>({});
  const history = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (history.current) history.current.scrollTop = history.current.scrollHeight;
  }, [session.messages.length, sending]);
  const renderMessageAttachments = (
    messageId: string,
    attachments: ApiProductOnboardingAttachment[],
  ) => {
    if (attachments.length === 0) return null;
    const txtList = attachments.filter((att) => att.kind === "txt");
    const imgList = attachments.filter((att) => att.kind === "image");

    return (
      <div className="grid min-w-0 gap-2">
        <div className="flex flex-wrap gap-2">
          {txtList.map((txt, index) => {
            const key = `${messageId}-txt-${index}`;
            const expanded = Boolean(expandedTxtIds[key]);
            return (
              <Button key={key} type="button" variant="outline" className="max-w-full" aria-expanded={expanded}
                onClick={() =>
                  setExpandedTxtIds((prev) => ({ ...prev, [key]: !prev[key] }))
                }
              >
                <Icon name="files" />
                <strong className="truncate">{txt.filename}</strong>
                <span className="shrink-0 text-muted-foreground">{txt.charCount} 字</span>
              </Button>
            );
          })}
          {imgList.map((img) => (
            <div className="grid w-24 gap-1 text-xs [&>img]:size-24 [&>img]:rounded-md [&>img]:object-cover [&>span]:truncate" key={`${messageId}-${img.imageId}`}>
              <img src={img.thumbnailPreviewUrl} alt={img.filename} loading="lazy" />
              <span title={img.filename}>{img.filename}</span>
            </div>
          ))}
        </div>
        {txtList.map((txt, index) => {
          const key = `${messageId}-txt-${index}`;
          if (!expandedTxtIds[key]) return null;
          return (
            <pre className="m-0 max-h-52 overflow-auto rounded-md bg-card p-2 whitespace-pre-wrap" key={`${key}-preview`}>
              {txt.content}
            </pre>
          );
        })}
      </div>
    );
  };

  const renderAssistantBody = (content: string) => {
    const parsed = parseAssistantContent(content);
    if (!parsed) {
      return <p className="whitespace-pre-wrap">{content}</p>;
    }
    return (
      <>
        {parsed.intro.map((line, i) => (
          <p className="whitespace-pre-wrap" key={`intro-${i}`}>
            {line}
          </p>
        ))}
        <ol className="my-2 grid list-decimal gap-1 pl-5">
          {parsed.numberedItems.map((item, i) => (
            <li key={`item-${i}`}>
              {item.label && <strong>{item.label}</strong>}
              {item.detail}
            </li>
          ))}
        </ol>
        {parsed.outro.map((line, i) => (
          <p className="whitespace-pre-wrap" key={`outro-${i}`}>
            {line}
          </p>
        ))}
      </>
    );
  };

  return <div ref={history} role="log" aria-label="建档消息记录"
    className="flex min-h-0 flex-1 flex-col gap-6 overflow-auto p-2 leading-relaxed wrap-anywhere">
    {session.messages.map(msg => msg.role === "user" ?
      <article key={msg.id} data-message-role="user" className="grid max-w-[88%] gap-2 self-end rounded-xl bg-muted p-4">
        {msg.content && <p className="whitespace-pre-wrap">{msg.content}</p>}
        {renderMessageAttachments(msg.id, msg.attachments)}
      </article> :
      <article key={msg.id} data-message-role="assistant" className="flex items-start gap-3">
        <BrandLogo size={24} />
        <div className="grid min-w-0 gap-2">
          {msg.content && renderAssistantBody(msg.content)}
          {renderMessageAttachments(msg.id, msg.attachments)}
          <time className="text-xs text-muted-foreground">{formatShortDateTime(msg.createdAt)}</time>
        </div>
      </article>)}
    {sending && <p role="status" className="animate-pulse">提取中…</p>}
  </div>;
}

export function OnboardingSessionView({ sessionId }: { sessionId: string }) {
  const scope = useDraftScope();
  const navigate = useNavigate();
  const query = useQuery({
    queryKey: queryKeys.onboarding(scope, sessionId),
    queryFn: () => productOnboardingApi.getSession(sessionId),
    enabled: scope !== "guest",
    refetchOnWindowFocus: false,
  });
  if (!query.data) return <AppShell activeNav="home" crumbs={[{ label: "首页", to: "/" }, { label: "新品建档" }]}>
    <main className="grid justify-items-center gap-3 p-12">
      {query.error ? <>
        <p role="alert">{query.error.message}</p>
        <Button onClick={() => void query.refetch()}>重试加载</Button>
        <Button variant="outline" onClick={() => void navigate({ to: "/" })}>返回首页</Button>
      </> : <p role="status">正在加载建档会话…</p>}
    </main>
  </AppShell>;
  const session = query.data;
  return <Session key={session.status + session.messages.length} session={session} />;
}

function Session({ session }: { session: ApiProductOnboardingSession }) {
  const { id, productCardId } = session;
  const completed = session.status === "completed";
  const scope = useDraftScope();
  const client = useQueryClient();
  const navigate = useNavigate();
  const draft = useSessionDraft(session);
  const reply = useHomeDraft(id);

  async function update(updated: ApiProductOnboardingSession) {
    await reply.clear();
    client.setQueryData(queryKeys.onboarding(scope, id), updated);
    void client.invalidateQueries({ queryKey: queryKeys.onboardingLists(scope) });
  }
  const send = useMutation({
    mutationFn: async () => {
      await Promise.all([draft.flush(), reply.flush()]);
      return productOnboardingApi.sendMessage(id, reply.payload());
    },
    onSuccess: update,
  });
  const publish = useMutation({
    mutationFn: async () => {
      await draft.flush();
      return productOnboardingApi.publish(id);
    },
    onSuccess: async result => {
      if (result.productCard) await refreshProducts(client, scope, result.productCard);
      await update(result.session);
    },
  });
  const busy = send.isPending || publish.isPending;
  const error = send.error?.message || reply.error;
  const done = PRODUCT_CARD_REQUIRED_FIELDS.length - draft.missing.length;
  async function leave(href: string) {
    // Unlike sending or publishing, navigation must still work if saving fails.
    await draft.flush().catch(() => {});
    void navigate({ href });
  }

  return <AppShell activeNav="home" fullHeight navigate={leave} crumbs={[{ label: "首页", to: "/" }, { label: session.title }]}
    statusText={completed ? "已入库 · 只读" : send.isPending ? "提取中…" : publish.isPending ? "保存中…" : draft.status || "建档中"}
    statusTone={busy || draft.isPending ? "running" : error || draft.error || publish.error ? "error" : "pass"}>
    <main className="flex min-h-0 flex-1 flex-col gap-4 p-5">
      {completed && <Card role="status" data-testid="onboarding-completed-banner" className="flex flex-wrap items-center gap-2 p-4">
        <strong className="mr-auto wrap-anywhere">商品信息卡「{session.draftCard.name || session.title}」已保存到商品库</strong>
        {productCardId && <>
          <ProductLinks productCardId={productCardId} completed />
          <Button variant="outline" size="sm" onClick={() => void navigate({ to: "/products", search: { selected: productCardId } })}>在商品库查看</Button>
        </>}
        <Button size="sm" onClick={() => void navigate({ to: "/" })}>继续录入新品</Button>
      </Card>}
      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1.2fr)_minmax(440px,1fr)] gap-4">
        <Card role="region" aria-label="建档对话栏" className="flex min-h-0 min-w-0 flex-col p-5">
          <header className="flex items-center gap-2">
            <Button variant="ghost" size="icon" aria-label="返回首页" onClick={() => leave("/")}><ArrowLeft /></Button>
            <h1 className="mr-auto! truncate text-lg" title={session.title}>{session.title}</h1>
            <Button variant="outline" className="shrink-0" onClick={() => leave("/")}><Plus />新建</Button>
          </header>
          <Messages session={session} sending={send.isPending} />
          {error && <div role="alert" className="flex items-center gap-2 text-destructive">
            <ModelSettingsMessage message={error} />
            <Button variant="outline" disabled={busy} onClick={() => send.mutate()}>重试发送</Button>
          </div>}
          {completed ? <div data-testid="chat-readonly-notice" className="flex items-center justify-between rounded-lg bg-muted p-3">
            已建卡 · 如需修改商品信息请前往商品库
            {productCardId && <Button size="sm" onClick={() => void navigate({ to: "/products", search: { selected: productCardId } })}>前往商品库</Button>}
          </div> : <OnboardingComposer {...reply.composer} variant="reply" existingSessionImages={draft.images}
            sending={busy || reply.restoring} onSubmit={() => send.mutate()} ariaLabel="补充商品信息输入框"
            placeholder="补充适用场景、包装清单或更正字段，也可以追加附件…" submitLabel="发送" />}
        </Card>
        <Card role="region" aria-label="商品信息卡面板" className="flex min-h-0 min-w-0 flex-col p-5">
          <header className="flex items-center gap-3">
            <h2 className="text-lg">商品信息卡</h2>
            <span className="text-xs text-muted-foreground">{draft.status}</span>
            <Badge className="ml-auto" variant={draft.missing.length ? "warning" : "success"} data-testid="required-progress-pill">
              {draft.missing.length ? `已填 ${done}/6 必填` : "6/6 必填已齐"}
            </Badge>
          </header>
          {draft.error && <div role="alert" className="flex items-center gap-2 text-destructive">
            {draft.error.message}<Button variant="outline" onClick={() => void draft.flush().catch(() => {})}>重试保存</Button>
          </div>}
          <ProductCardEditorForm fields={session.draftCard} supplierImages={draft.images} onFieldsChange={draft.changeFields}
            onSupplierImagesChange={draft.changeImages} onSubmit={() => publish.mutate()} submitLabel="保存到商品库"
            error={publish.error} submitting={publish.isPending} disabled={send.isPending} readOnly={completed} idPrefix={"onboarding-" + id} />
        </Card>
      </div>
    </main>
  </AppShell>;
}
