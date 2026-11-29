import { useState } from "react";
import { Loader2, ShieldCheck } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called once the number is verified, so the caller can retry the save. */
  onVerified?: () => void;
};

/**
 * Two-step mobile verification for the kitchen designer.
 *
 * Step 1 sends a code through Twilio Verify; step 2 checks it. The server stores
 * only a hash and the last four digits, so this dialog never echoes the number
 * back beyond those four.
 *
 * Deliberately NOT prefilled with the design's customer phone: that is the
 * homeowner's number, while this check is about the account holder.
 */
export function DesignerPhoneVerificationDialog({ open, onOpenChange, onVerified }: Props) {
  const [step, setStep] = useState<"phone" | "code">("phone");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [phoneLast4, setPhoneLast4] = useState<string | null>(null);

  const reset = () => {
    setStep("phone");
    setCode("");
    setPhoneLast4(null);
  };

  const sendCode = trpc.designerAccess.sendCode.useMutation({
    onSuccess: (result) => {
      setPhoneLast4(result.phoneLast4 ?? null);
      setStep("code");
      setCode("");
      toast.success("Code sent", { description: "Enter the code from the text message." });
    },
    onError: (error) => toast.error("Could not send a code", { description: error.message }),
  });

  const verifyCode = trpc.designerAccess.verifyCode.useMutation({
    onSuccess: () => {
      toast.success("Mobile number verified", { description: "You can save designs now." });
      onOpenChange(false);
      reset();
      onVerified?.();
    },
    onError: (error) => toast.error("That code did not work", { description: error.message }),
  });

  const busy = sendCode.isPending || verifyCode.isPending;
  const digits = code.replace(/\D/g, "");

  function close(next: boolean) {
    if (!next && busy) return;
    if (!next) reset();
    onOpenChange(next);
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5" />
            Verify your mobile number
          </DialogTitle>
          <DialogDescription>
            {step === "phone"
              ? "We text a short code to confirm it is you. Three designs are free after that."
              : `We sent a code to the number ending in ${phoneLast4 ?? "your digits"}.`}
          </DialogDescription>
        </DialogHeader>

        {step === "phone" ? (
          <div className="space-y-2">
            <Label htmlFor="designer-verify-phone">Mobile number</Label>
            <Input
              id="designer-verify-phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder="(555) 555-0199"
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && phone.trim().length >= 7 && !busy) {
                  sendCode.mutate({ phone: phone.trim() });
                }
              }}
              disabled={busy}
            />
            <p className="text-xs text-muted-foreground">
              A U.S./Canada 10-digit number works as-is. Use a country code for other numbers.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            <Label htmlFor="designer-verify-code">Code</Label>
            <Input
              id="designer-verify-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="123456"
              maxLength={10}
              value={code}
              onChange={(event) => setCode(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && digits.length >= 4 && !busy) {
                  verifyCode.mutate({ phone: phone.trim(), code: digits });
                }
              }}
              disabled={busy}
              autoFocus
            />
            <button
              type="button"
              className="text-xs underline text-muted-foreground disabled:opacity-50"
              disabled={busy}
              onClick={() => sendCode.mutate({ phone: phone.trim() })}
            >
              Send a new code
            </button>
          </div>
        )}

        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="ghost" onClick={() => close(false)} disabled={busy}>
            Cancel
          </Button>
          {step === "phone" ? (
            <Button
              onClick={() => sendCode.mutate({ phone: phone.trim() })}
              disabled={busy || phone.trim().length < 7}
            >
              {sendCode.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Send code
            </Button>
          ) : (
            <Button
              onClick={() => verifyCode.mutate({ phone: phone.trim(), code: digits })}
              disabled={busy || digits.length < 4}
            >
              {verifyCode.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Verify
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
