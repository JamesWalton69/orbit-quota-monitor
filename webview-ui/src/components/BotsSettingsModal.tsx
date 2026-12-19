import { useEffect, useState } from 'react';
import {
  RiNotification3Line,
  RiSendPlaneLine,
  RiShieldCheckLine,
} from '@remixicon/react';
import { Chip } from '@/components/base/badges/chip';
import { Button } from '@/components/base/buttons/button';
import { Divider } from '@/components/base/divider/divider';
import { Input } from '@/components/base/input/input';
import {
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
} from '@/components/base/modal/modal';
import { Select, SelectItem } from '@/components/base/select/select';
import { Switch } from '@/components/base/switch/switch';
import { postToExtension } from '../lib/vscode';
import type { BotSettingsPublic, WhatsAppMode } from '../types';

interface BotsSettingsModalProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  bots: BotSettingsPublic;
  lastBotTest: { channel: 'telegram' | 'whatsapp' | 'cloudflare'; ok: boolean; message: string; at: number } | null;
  lastBotSave: { ok: boolean; message: string; at: number } | null;
}

export function BotsSettingsModal({
  isOpen,
  onOpenChange,
  bots,
  lastBotTest,
  lastBotSave,
}: BotsSettingsModalProps) {
  const [enableRadarNotification, setEnableRadarNotification] = useState(bots.enableRadarNotification);

  // Telegram state
  const [tgEnabled, setTgEnabled] = useState(bots.telegram.enabled);
  const [tgChatId, setTgChatId] = useState(bots.telegram.chatId);
  const [tgToken, setTgToken] = useState('');
  const [clearTgToken, setClearTgToken] = useState(false);
  const [tgRadar, setTgRadar] = useState(bots.telegram.notifyOnRadar60m);
  const [tgWarn, setTgWarn] = useState(bots.telegram.notifyOnWarning);
  const [tgEmpty, setTgEmpty] = useState(bots.telegram.notifyOnEmpty);
  const [tgRestored, setTgRestored] = useState(bots.telegram.notifyOnRestored);

  // WhatsApp state
  const [waEnabled, setWaEnabled] = useState(bots.whatsapp.enabled);
  const [waMode, setWaMode] = useState<WhatsAppMode>(bots.whatsapp.mode);
  const [waPhoneId, setWaPhoneId] = useState(bots.whatsapp.phoneNumberId);
  const [waRecipient, setWaRecipient] = useState(bots.whatsapp.recipientPhone);
  const [waBridgeUrl, setWaBridgeUrl] = useState(bots.whatsapp.bridgeUrl);
  const [waAccessToken, setWaAccessToken] = useState('');
  const [clearWaAccessToken, setClearWaAccessToken] = useState(false);
  const [waBridgeKey, setWaBridgeKey] = useState('');
  const [clearWaBridgeKey, setClearWaBridgeKey] = useState(false);
  const [waRadar, setWaRadar] = useState(bots.whatsapp.notifyOnRadar60m);
  const [waWarn, setWaWarn] = useState(bots.whatsapp.notifyOnWarning);
  const [waEmpty, setWaEmpty] = useState(bots.whatsapp.notifyOnEmpty);
  const [waRestored, setWaRestored] = useState(bots.whatsapp.notifyOnRestored);

  // Cloudflare Pages Sync state
  const [cfEnabled, setCfEnabled] = useState(bots.cloudflare?.enabled ?? false);
  const [cfSyncUrl, setCfSyncUrl] = useState(bots.cloudflare?.syncUrl ?? '');
  const [cfSecret, setCfSecret] = useState('');
  const [clearCfSecret, setClearCfSecret] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setEnableRadarNotification(bots.enableRadarNotification);
    setTgEnabled(bots.telegram.enabled);
    setTgChatId(bots.telegram.chatId);
    setTgToken('');
    setClearTgToken(false);
    setTgRadar(bots.telegram.notifyOnRadar60m);
    setTgWarn(bots.telegram.notifyOnWarning);
    setTgEmpty(bots.telegram.notifyOnEmpty);
    setTgRestored(bots.telegram.notifyOnRestored);

    setWaEnabled(bots.whatsapp.enabled);
    setWaMode(bots.whatsapp.mode);
    setWaPhoneId(bots.whatsapp.phoneNumberId);
    setWaRecipient(bots.whatsapp.recipientPhone);
    setWaBridgeUrl(bots.whatsapp.bridgeUrl);
    setWaAccessToken('');
    setClearWaAccessToken(false);
    setWaBridgeKey('');
    setClearWaBridgeKey(false);
    setWaRadar(bots.whatsapp.notifyOnRadar60m);
    setWaWarn(bots.whatsapp.notifyOnWarning);
    setWaEmpty(bots.whatsapp.notifyOnEmpty);
    setWaRestored(bots.whatsapp.notifyOnRestored);

    setCfEnabled(bots.cloudflare?.enabled ?? false);
    setCfSyncUrl(bots.cloudflare?.syncUrl ?? '');
    setCfSecret('');
    setClearCfSecret(false);
  }, [isOpen, bots]);

  const handleSave = () => {
    postToExtension({
      command: 'saveBotConfig',
      payload: {
        enableRadarNotification,
        telegram: {
          enabled: tgEnabled,
          chatId: tgChatId.trim(),
          botToken: tgToken.trim() || undefined,
          clearBotToken: clearTgToken,
          notifyOnRadar60m: tgRadar,
          notifyOnWarning: tgWarn,
          notifyOnEmpty: tgEmpty,
          notifyOnRestored: tgRestored,
        },
        whatsapp: {
          enabled: waEnabled,
          mode: waMode,
          phoneNumberId: waPhoneId.trim(),
          recipientPhone: waRecipient.trim(),
          bridgeUrl: waBridgeUrl.trim(),
          accessToken: waAccessToken.trim() || undefined,
          clearAccessToken: clearWaAccessToken,
          bridgeApiKey: waBridgeKey.trim() || undefined,
          clearBridgeApiKey: clearWaBridgeKey,
          notifyOnRadar60m: waRadar,
          notifyOnWarning: waWarn,
          notifyOnEmpty: waEmpty,
          notifyOnRestored: waRestored,
        },
        cloudflare: {
          enabled: cfEnabled,
          syncUrl: cfSyncUrl.trim(),
          syncSecret: cfSecret.trim() || undefined,
          clearSyncSecret: clearCfSecret,
        },
      },
    });
  };

  return (
    <Modal isOpen={isOpen} onOpenChange={onOpenChange} size="lg">
      {({ close }) => (
        <>
          <ModalHeader
            icon={RiNotification3Line}
            title="Alerts, Telegram & WhatsApp Bots"
            description="Tokens and API keys are stored only in your OS keychain via VS Code SecretStorage."
          />

          <ModalBody className="flex flex-col gap-5">
            {lastBotSave && (
              <div className="flex items-center justify-between rounded-xl border border-separator-border bg-background-secondary-default px-3 py-2">
                <span className="text-body-regular text-text-primary">{lastBotSave.message}</span>
                <Chip variant="caption" color={lastBotSave.ok ? 'lime' : 'rose'}>
                  {lastBotSave.ok ? 'Saved' : 'Error'}
                </Chip>
              </div>
            )}

            {lastBotTest && (
              <div className="flex items-center justify-between rounded-xl border border-separator-border bg-background-secondary-default px-3 py-2">
                <span className="text-body-regular text-text-primary">
                  {lastBotTest.channel.toUpperCase()}: {lastBotTest.message}
                </span>
                <Chip variant="caption" color={lastBotTest.ok ? 'lime' : 'rose'}>
                  {lastBotTest.ok ? 'Delivered' : 'Failed'}
                </Chip>
              </div>
            )}

            <div className="flex items-center justify-between rounded-xl border border-separator-border bg-background-secondary-default p-3">
              <div>
                <p className="text-body-medium text-text-primary">In-IDE 60-minute radar alerts</p>
                <p className="text-caption-1-medium text-text-secondary">
                  Show a VS Code notification once per cycle when an account enters the final 60 minutes.
                </p>
              </div>
              <Switch isSelected={enableRadarNotification} onChange={setEnableRadarNotification} aria-label="In-IDE 60-minute radar alerts" />
            </div>

            <Divider />

            {/* Telegram Section */}
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h3 className="text-headline-medium text-text-primary">Telegram Bot</h3>
                  <Chip variant="caption" color={bots.telegram.hasBotToken && !clearTgToken ? 'lime' : 'neutral'}>
                    <RiShieldCheckLine className="me-1 size-3.5" aria-hidden />
                    {bots.telegram.hasBotToken && !clearTgToken ? 'Token in Keychain' : 'No token'}
                  </Chip>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    size="small"
                    leadingIcon={RiSendPlaneLine}
                    onClick={() => postToExtension({ command: 'testBot', channel: 'telegram' })}
                  >
                    Test Telegram
                  </Button>
                  <Switch isSelected={tgEnabled} onChange={setTgEnabled}>
                    Enabled
                  </Switch>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Input
                  label="Bot Token (BotFather)"
                  type="password"
                  placeholder={bots.telegram.hasBotToken ? 'Leave blank to keep stored token' : '123456:ABC-DEF...'}
                  value={tgToken}
                  onChange={(v) => {
                    setTgToken(v);
                    if (v) setClearTgToken(false);
                  }}
                />
                <Input
                  label="Chat ID"
                  placeholder="e.g. 987654321 or -100..."
                  value={tgChatId}
                  onChange={setTgChatId}
                />
              </div>

              {bots.telegram.hasBotToken && (
                <div>
                  <Button variant="ghost" size="xs" onClick={() => setClearTgToken((v) => !v)}>
                    {clearTgToken ? 'Undo clear stored token' : 'Clear stored Telegram token on save'}
                  </Button>
                </div>
              )}

              <div className="flex flex-wrap gap-4 pt-1">
                <Switch size="sm" isSelected={tgRadar} onChange={setTgRadar}>&lt;=60m radar</Switch>
                <Switch size="sm" isSelected={tgWarn} onChange={setTgWarn}>Low warning</Switch>
                <Switch size="sm" isSelected={tgEmpty} onChange={setTgEmpty}>Depleted (0%)</Switch>
                <Switch size="sm" isSelected={tgRestored} onChange={setTgRestored}>Reset restored</Switch>
              </div>
            </div>

            <Divider />

            {/* WhatsApp Section */}
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h3 className="text-headline-medium text-text-primary">WhatsApp Bot</h3>
                  <Chip
                    variant="caption"
                    color={
                      (waMode === 'meta-cloud' ? bots.whatsapp.hasAccessToken : bots.whatsapp.hasBridgeApiKey)
                        ? 'lime'
                        : 'neutral'
                    }
                  >
                    <RiShieldCheckLine className="me-1 size-3.5" aria-hidden />
                    {waMode === 'meta-cloud'
                      ? bots.whatsapp.hasAccessToken
                        ? 'Meta Token in Keychain'
                        : 'No Meta token'
                      : bots.whatsapp.hasBridgeApiKey
                        ? 'Bridge Key in Keychain'
                        : 'Bridge optional key'}
                  </Chip>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    size="small"
                    leadingIcon={RiSendPlaneLine}
                    onClick={() => postToExtension({ command: 'testBot', channel: 'whatsapp' })}
                  >
                    Test WhatsApp
                  </Button>
                  <Switch isSelected={waEnabled} onChange={setWaEnabled}>
                    Enabled
                  </Switch>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Select
                  label="Delivery mode"
                  selectedKey={waMode}
                  onSelectionChange={(key) => {
                    if (key) setWaMode(String(key) as WhatsAppMode);
                  }}
                >
                  <SelectItem id="meta-cloud">Meta WhatsApp Cloud API</SelectItem>
                  <SelectItem id="custom-bridge">Local / HTTPS Bridge (WAHA / Evolution / Webhook)</SelectItem>
                </Select>

                <Input
                  label="Recipient Phone (E.164)"
                  type="tel"
                  placeholder="e.g. 8801712345678"
                  value={waRecipient}
                  onChange={setWaRecipient}
                />
              </div>

              {waMode === 'meta-cloud' ? (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Input
                    label="Phone Number ID"
                    placeholder="Meta Graph Phone Number ID"
                    value={waPhoneId}
                    onChange={setWaPhoneId}
                  />
                  <Input
                    label="WhatsApp Cloud Access Token"
                    type="password"
                    placeholder={bots.whatsapp.hasAccessToken ? 'Leave blank to keep stored token' : 'EAAG...'}
                    value={waAccessToken}
                    onChange={(v) => {
                      setWaAccessToken(v);
                      if (v) setClearWaAccessToken(false);
                    }}
                  />
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Input
                    label="Bridge Endpoint URL"
                    type="url"
                    placeholder="http://127.0.0.1:3000/api/sendText"
                    hint="Allows HTTPS public endpoints or loopback http://127.0.0.1 / localhost"
                    value={waBridgeUrl}
                    onChange={setWaBridgeUrl}
                  />
                  <Input
                    label="Bridge API Key (optional)"
                    type="password"
                    placeholder={bots.whatsapp.hasBridgeApiKey ? 'Leave blank to keep stored key' : 'Bearer / X-Api-Key'}
                    value={waBridgeKey}
                    onChange={(v) => {
                      setWaBridgeKey(v);
                      if (v) setClearWaBridgeKey(false);
                    }}
                  />
                </div>
              )}

              <div className="flex flex-wrap gap-4 pt-1">
                <Switch size="sm" isSelected={waRadar} onChange={setWaRadar}>&lt;=60m radar</Switch>
                <Switch size="sm" isSelected={waWarn} onChange={setWaWarn}>Low warning</Switch>
                <Switch size="sm" isSelected={waEmpty} onChange={setWaEmpty}>Depleted (0%)</Switch>
                <Switch size="sm" isSelected={waRestored} onChange={setWaRestored}>Reset restored</Switch>
              </div>
            </div>

            <Divider />

            {/* Cloudflare Pages Sync Section */}
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h3 className="text-headline-medium text-text-primary">Cloudflare Pages Sync</h3>
                  <Chip
                    variant="caption"
                    color={bots.cloudflare?.hasSyncSecret && !clearCfSecret ? 'lime' : 'neutral'}
                  >
                    <RiShieldCheckLine className="me-1 size-3.5" aria-hidden />
                    {bots.cloudflare?.hasSyncSecret && !clearCfSecret ? 'Secret in Keychain' : 'No secret'}
                  </Chip>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    size="small"
                    leadingIcon={RiSendPlaneLine}
                    onClick={() => postToExtension({ command: 'testBot', channel: 'cloudflare' })}
                  >
                    Test Sync
                  </Button>
                  <Switch isSelected={cfEnabled} onChange={setCfEnabled}>
                    Enabled
                  </Switch>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Input
                  label="Pages Sync URL"
                  type="url"
                  placeholder="https://your-site.pages.dev/api/sync"
                  hint="Pushes sanitized snapshots only when clicking Refresh or Test Sync (no automatic background website calls)"
                  value={cfSyncUrl}
                  onChange={setCfSyncUrl}
                />
                <Input
                  label="SYNC_SECRET Bearer Token"
                  type="password"
                  placeholder={bots.cloudflare?.hasSyncSecret ? 'Leave blank to keep stored secret' : 'Min 16-char secret'}
                  value={cfSecret}
                  onChange={(v) => {
                    setCfSecret(v);
                    if (v) setClearCfSecret(false);
                  }}
                />
              </div>

              {bots.cloudflare?.hasSyncSecret && (
                <div>
                  <Button variant="ghost" size="xs" onClick={() => setClearCfSecret((v) => !v)}>
                    {clearCfSecret ? 'Undo clear stored sync secret' : 'Clear stored sync secret on save'}
                  </Button>
                </div>
              )}
            </div>
          </ModalBody>

          <ModalFooter>
            <Button variant="secondary" onClick={close}>
              Close
            </Button>
            <Button variant="primary" onClick={handleSave}>
              Save alert settings
            </Button>
          </ModalFooter>
        </>
      )}
    </Modal>
  );
}
