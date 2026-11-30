import * as Dialog from "@radix-ui/react-dialog";
import { ArrowUpRight, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  WHITEOAK_READING_ORDER,
  WHITEOAK_RULES,
  WHITEOAK_SOURCES,
  type MaterialSource,
} from "@/lib/cot/white-oak-materials";

const KIND_LABEL: Record<MaterialSource["kind"], string> = {
  teaching: "Teaching",
  source: "Weekly read",
  report: "Report",
  social: "Channel",
};

/**
 * The source material behind the White Oak reading, in one place. Every entry
 * links out to the page it was read from and quotes the rule it contributes.
 */
export function WhiteOakSources({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-bg/70" />
        <Dialog.Content className="fixed inset-x-0 bottom-0 z-50 flex max-h-[92dvh] flex-col rounded-t-xl bg-bg-elevated shadow-[var(--shadow-border)] outline-none sm:inset-auto sm:top-1/2 sm:left-1/2 sm:max-h-[86dvh] sm:w-[min(94vw,44rem)] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-xl">
          <header className="flex items-start justify-between gap-4 border-b border-border px-4 py-4 sm:px-6">
            <div className="min-w-0">
              <Dialog.Title className="font-display text-2xl font-medium text-fg">
                The sources behind the read
              </Dialog.Title>
              <Dialog.Description className="mt-1 text-sm leading-relaxed text-muted">
                Kevin Araujo&apos;s White Oak material on the CFTC report and the force of price, with the
                rule each source contributes.
              </Dialog.Description>
            </div>
            <Button variant="quiet" size="icon" onClick={onClose} aria-label="Close sources">
              <X className="size-5" />
            </Button>
          </header>

          <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-4 py-5 sm:px-6">
            <section>
              <h3 className="font-display text-lg text-fg">His reading order</h3>
              <ol className="mt-3 space-y-2">
                {WHITEOAK_READING_ORDER.map((item, index) => (
                  <li key={item.step} className="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-2 rounded-md bg-bg p-3 text-sm shadow-[var(--shadow-border)]">
                    <span className="font-mono text-xs text-accent">{String(index + 1).padStart(2, "0")}</span>
                    <span className="min-w-0">
                      <span className="block font-medium text-fg">{item.step}</span>
                      <span className="mt-0.5 block break-words text-xs leading-relaxed text-muted">{item.detail}</span>
                    </span>
                  </li>
                ))}
              </ol>
            </section>

            <section>
              <h3 className="font-display text-lg text-fg">Rules this app implements</h3>
              <ul className="mt-3 space-y-1.5">
                {WHITEOAK_RULES.map((rule) => (
                  <li key={rule} className="flex gap-2 text-sm leading-relaxed text-fg">
                    <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true" />
                    <span className="min-w-0 break-words">{rule}</span>
                  </li>
                ))}
              </ul>
            </section>

            <section>
              <h3 className="font-display text-lg text-fg">Every source</h3>
              <p className="mt-1 text-xs text-subtle">
                Each quote was read from the linked page. Paid course video content is not reproduced here.
              </p>
              <ul className="mt-3 space-y-2">
                {WHITEOAK_SOURCES.map((source) => (
                  <li key={source.id} className="rounded-md bg-bg p-3 shadow-[var(--shadow-border)]">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                      <a
                        href={source.url}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="inline-flex min-w-0 items-center gap-1 text-sm font-medium text-fg underline decoration-border underline-offset-4 hover:decoration-accent"
                      >
                        <span className="break-words">{source.title}</span>
                        <ArrowUpRight className="size-3.5 shrink-0" />
                      </a>
                      <span className="flex shrink-0 items-center gap-2 text-[10px] uppercase tracking-[0.12em]">
                        <span className="text-subtle">{KIND_LABEL[source.kind]}</span>
                        {source.rule ? <span className="rounded-full border border-accent/40 px-2 py-0.5 text-accent">rule</span> : null}
                      </span>
                    </div>
                    <blockquote className="mt-2 border-l border-accent/40 pl-3 text-xs leading-relaxed text-muted">
                      {source.quote}
                    </blockquote>
                    <p className="mt-2 text-xs leading-relaxed text-subtle">{source.use}</p>
                  </li>
                ))}
              </ul>
            </section>

            <p className={cn("rounded-md bg-bg p-3 text-xs leading-relaxed text-subtle shadow-[var(--shadow-border)]")}>
              This app is an independent reading of the public CFTC report and is not affiliated with White
              Oak Trading University. The analysis here is a study aid, not advice, and price has to
              confirm every read.
            </p>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
