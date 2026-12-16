import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
export function SmsSetup({
  close,
  current,
}: {
  close: () => void;
  current?: string;
}) {
  const { t, i18n } = useTranslation();
  const [accountSid, account] = useState(""),
    [authToken, token] = useState(""),
    [sender, select] = useState(""),
    [url, setUrl] = useState(""),
    [numbers, list] = useState<string[]>([]),
    [error, fail] = useState(""),
    [busy, wait] = useState(false);
  async function run(action: string) {
    wait(true);
    fail("");
    try {
      const r = await fetch("/api/integrations/sms/" + action, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          action === "disconnect" ? {} : { accountSid, authToken, sender },
        ),
      });
      const data = await r.json();
      if (!r.ok) {
        fail(data.error === "account_conflict" ? t("connectionState.account_conflict") :
                data.error === "setup_incomplete" ? t("connectionState.setup_incomplete") :
                data.error === "needs_attention" ? t("connectionState.needs_attention") :
                data.error === "provider_restricted" ? t("connectionState.provider_restricted") : t("connectionState.temporarily_unavailable"));
        return;
      }
      if (action === "numbers") {
        list(data.numbers);
        select(data.numbers[0] || "");
        setUrl(data.url);
        if (!data.numbers.length) fail(t("smsSetup.none"));
      } else close();
    } catch {
      fail(t("providerSetup.unavailable"));
    } finally {
      wait(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent dir={i18n.dir()} className="max-h-[90dvh] overflow-auto">
        <DialogTitle>
          {t("smsFields.title")} <bdi dir="ltr">{current}</bdi>
        </DialogTitle>
        <DialogDescription>{t("smsSetup.help")}</DialogDescription>
        <label>
          {t("smsFields.sid")}
          <Input
            dir="ltr"
            disabled={busy}
            value={accountSid}
            onChange={(e) => {
              account(e.target.value.trim());
              list([]);
            }}
          />
        </label>
        <label>
          {t("smsFields.token")}
          <Input
            type="password"
            autoComplete="off"
            dir="ltr"
            disabled={busy}
            value={authToken}
            onChange={(e) => {
              token(e.target.value.trim());
              list([]);
            }}
          />
        </label>
        <Button
          disabled={busy || !accountSid || !authToken}
          onClick={() => run("numbers")}
        >
          {t("smsSetup.find")}
        </Button>
        {!!numbers.length && (
          <>
            <select
              aria-label={t("smsSetup.find")}
              className="border rounded p-2"
              dir="ltr"
              value={sender}
              onChange={(e) => select(e.target.value)}
            >
              {numbers.map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
            <p>{t("smsSetup.hook")}</p>
            <code className="break-all" dir="ltr">
              {url}
            </code>
            <Button disabled={busy || !sender} onClick={() => run("connect")}>
              {t("integrationSettings.connect")}
            </Button>
          </>
        )}
        {error && <p role="alert">{error}</p>}
        {current && (
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => run("disconnect")}
          >
            {t("integrationSettings.disconnect")}
          </Button>
        )}
      </DialogContent>
    </Dialog>
  );
}
