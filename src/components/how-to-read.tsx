import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";

export function HowToRead({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-bg/70" />
        <Dialog.Content className="fixed inset-x-0 bottom-0 z-50 max-h-[88dvh] overflow-y-auto rounded-t-xl bg-bg-elevated p-6 shadow-[var(--shadow-border)] outline-none sm:inset-auto sm:top-1/2 sm:left-1/2 sm:w-full sm:max-w-xl sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-xl">
          <div className="flex items-start justify-between gap-4">
            <Dialog.Title className="font-display text-2xl font-medium text-fg">
              How White Oak reads the COT
            </Dialog.Title>
            <Button variant="quiet" size="icon" onClick={onClose} aria-label="Close">
              <X className="size-5" />
            </Button>
          </div>
          <div className="mt-5 space-y-4 text-sm leading-relaxed text-muted">
            <p>
              Legacy Futures Only Commitments of Traders groups reportable positions as
              non-commercial, commercial, and non-reportable. These are CFTC classifications, not
              verified identities for every trader in a group.
            </p>
            <p>
              <strong className="font-medium text-fg">Non-commercials are the institutions.</strong>{" "}
              In White Oak&apos;s words this is the book that moves price: the largest banks, hedge funds and
              other major institutions. Read it as long, short, total, % long and % short per report, and
              follow how those five numbers change week to week.
            </p>
            <p>
              <strong className="font-medium text-fg">Commercials are hedgers, read the other way.</strong>{" "}
              This group is businesses hedging real exposure, so their book is inverse context: commercial
              net shorts support a bid interpretation, commercial net longs support an offer interpretation.
              They are not &ldquo;the smart money&rdquo; and they are not speculators.
            </p>
            <p>
              <strong className="font-medium text-fg">An extreme is a record, and it is fuel.</strong>{" "}
              White Oak compares today&apos;s book with the high and low of its own history — &ldquo;exceeding
              previous extremes&rdquo;, &ldquo;all-time high on their shorts&rdquo;. An extreme is the fuel
              for profit taking, not a reversal entry, and it is judged with the history that existed at that
              report, never with later prints.
            </p>
            <p>
              <strong className="font-medium text-fg">The sequence comes before the label.</strong>{" "}
              Institutions accumulate, push price into expansion, take profits, distribute, then re-accumulate.
              Name the stage first; a stance without a stage is just a number.
            </p>
            <p>
              <strong className="font-medium text-fg">The force of price.</strong>{" "}
              Every market carries a monthly and a weekly line of trend, temporary force and momentum, read
              from the last confirmed swing high and low. When the two timeframes disagree, his answer is to
              wait. The detail panel now prints that row alongside the positioning read.
            </p>
            <p>
              <strong className="font-medium text-fg">The White Oak difference is this app&apos;s own
              measure.</strong>{" "}
              Difference = institutional net − commercial net, with a 0&ndash;100 percentile of its own
              history and a 13-week average to damp noise. It is a convenient summary of &ldquo;institutions
              long while hedgers are short&rdquo;, not a published White Oak number; the sources for
              everything here are one tap away under Sources.
            </p>
            <p>
              <strong className="font-medium text-fg">Price still has to confirm.</strong>{" "}
              &ldquo;Follow the storyline before the signal.&rdquo; A weekly trend has to form, or weekly
              supply has to be removed, before his read becomes a trade. That is why the app&apos;s default
              action is WAIT and why a trade label needs a saved zone, price inside it and a reaction.
            </p>
            <p>
              <strong className="font-medium text-fg">Retail is not part of the COT read.</strong>{" "}
              He reads the non-reportable book only as context. Crowded retail against a stretched institution
              book is a warning about risk, never a standalone trigger.
            </p>
            <p>
              <strong className="font-medium text-fg">Open interest and retail are context, not score.</strong>{" "}
              Exchange open interest changes participation, not direction, and his public method never scores
              it; his own &ldquo;total size&rdquo; is the group&apos;s own book, which the app prints. Retail
              is a separate sentiment tool in his material. Neither moves the stance.
            </p>
            <p>
              <strong className="font-medium text-fg">Commercial extremes are context too.</strong>{" "}
              A record commercial book is read through the institutional story — the hedging context
              confirms or counters by one point — rather than as a contrarian entry on its own.
            </p>
            <p>
              <strong className="font-medium text-fg">News alignment</strong> compares recent
              instrument-specific headlines with the current stance. Aligned means the headline tone supports
              the COT read; Diverged means it points the other way; Neutral means there is no reliable
              directional signal. News is context, not confirmation by itself.
            </p>
            <p>
              The board fetches the latest available CFTC report when it loads or when you press
              Refresh. CFTC publishes Friday data for Tuesday&rsquo;s close, so the displayed date is
              the position date, not the publication date. If the live feed is unavailable, the
              board marks itself as a snapshot. Always confirm the read against chart zones before
              acting.
            </p>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
