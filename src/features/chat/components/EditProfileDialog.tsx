/**
 * Edit-profile dialog (ported from the app's `edit-profile-dialog.tsx`). Updates
 * the user's own kind-0 profile (name / about / picture). Publishing the active æ
 * address into `aeAddress` is an explicit, confirmed choice: the user opts in, then
 * confirms in a second dialog showing the exact address before it is published to
 * public relays (the confirm-and-review shape from the app's
 * `transaction-sign-dialog.tsx`). Turning the choice off removes the address from
 * the profile. Only the fields the user changed are published: the profile may not
 * have loaded yet, and an empty field would then erase what is there. Requires an
 * unlocked session (the publish path signs through the revocable identity).
 */
import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';

import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { useAccount } from '@/hooks';

import { useChat } from '../hooks/useChat';
import type { Profile } from '../core/types';

export interface EditProfileDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

type Edits = {
  name?: string;
  about?: string;
  picture?: string;
  shareAddress?: boolean;
};

export const EditProfileDialog = ({ open, onOpenChange }: EditProfileDialogProps) => {
  const { profile, profileService } = useChat();
  const { activeAccount } = useAccount();

  const [edits, setEdits] = useState<Edits>({});
  // Until the profile has loaded, an empty field is one not filled in yet, not one cleared.
  const edit = (field: keyof Edits, value: string | boolean) => setEdits((prev) => ({
    ...prev, [field]: value || profile ? value : undefined,
  }));
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The address that would be published: the unlocked account, or — so a locked
  // session can still toggle the choice off — the one already on the profile.
  const publishableAddress = activeAccount ?? profile?.aeAddress ?? '';

  useEffect(() => {
    if (open) {
      setEdits({});
      setConfirmOpen(false);
      setError(null);
    }
  }, [open]);

  const commit = async () => {
    if (!profileService) {
      setError('Chat is not ready — unlock chat first.');
      return;
    }
    setIsSaving(true);
    setError(null);
    try {
      const updates: Partial<Profile> = {};
      (['name', 'about', 'picture'] as const).forEach((field) => {
        const value = edits[field];
        if (value !== undefined) updates[field] = value.trim();
      });
      if (edits.shareAddress !== undefined) {
        updates.aeAddress = edits.shareAddress ? publishableAddress : undefined;
      }
      if (Object.keys(updates).length) await profileService.updateMyProfile(updates);
      setConfirmOpen(false);
      onOpenChange(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save profile.');
    } finally {
      setIsSaving(false);
    }
  };

  const onSave = () => {
    // Opting to publish the address needs an explicit confirm; turning it off does not.
    if (edits.shareAddress && publishableAddress) {
      setConfirmOpen(true);
      return;
    }
    commit();
  };

  return (
    <>
      <Dialog open={open && !confirmOpen} onOpenChange={onOpenChange}>
        <DialogContent className="chat-dialog max-w-md">
          <DialogHeader>
            <DialogTitle>Edit chat profile</DialogTitle>
          </DialogHeader>

          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <Label htmlFor="chat-profile-name">Name</Label>
              <Input
                id="chat-profile-name"
                value={edits.name ?? profile?.name ?? ''}
                onChange={(e) => edit('name', e.target.value)}
                placeholder="Display name"
                maxLength={50}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="chat-profile-about">About</Label>
              <Textarea
                id="chat-profile-about"
                value={edits.about ?? profile?.about ?? ''}
                onChange={(e) => edit('about', e.target.value)}
                placeholder="A short bio"
                maxLength={500}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="chat-profile-picture">Picture URL</Label>
              <Input
                id="chat-profile-picture"
                value={edits.picture ?? profile?.picture ?? ''}
                onChange={(e) => edit('picture', e.target.value)}
                placeholder="https://…"
              />
            </div>
            <div className="flex items-start gap-2">
              <Checkbox
                id="chat-profile-share-ae"
                className="mt-0.5"
                checked={edits.shareAddress ?? !!profile?.aeAddress}
                onCheckedChange={(v) => edit('shareAddress', v === true)}
                disabled={isSaving || !publishableAddress}
              />
              <div className="flex flex-col gap-0.5">
                <Label htmlFor="chat-profile-share-ae" className="leading-snug">
                  Show my æternity address on my public profile
                </Label>
                <p className="text-xs text-muted-foreground">
                  {publishableAddress
                    ? 'Others in chat can see and tip your wallet. You’ll confirm before it’s published.'
                    : 'Unlock your wallet to share your æternity address.'}
                </p>
              </div>
            </div>
            {error && <p className="text-xs text-error">{error}</p>}
          </div>

          <DialogFooter>
            <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={isSaving}>
              Cancel
            </Button>
            <Button onClick={onSave} disabled={isSaving}>
              {isSaving && !confirmOpen ? (
                <>
                  <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                  Saving…
                </>
              ) : 'Save'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={open && confirmOpen}
        onOpenChange={(o) => { if (!isSaving) setConfirmOpen(o); }}
      >
        <DialogContent className="chat-dialog max-w-md">
          <DialogHeader>
            <DialogTitle>Publish your æternity address?</DialogTitle>
            <DialogDescription>
              This adds your æternity address to your public chat profile. Anyone on the
              network can see it, and copies already sent to relays cannot be recalled.
            </DialogDescription>
          </DialogHeader>

          <div className="rounded-md border bg-muted/40 p-3">
            <p className="text-xs text-muted-foreground">Address to publish</p>
            <p className="mt-1 break-all font-mono text-sm">{publishableAddress}</p>
          </div>

          {/* The edit dialog behind this one is unmounted while confirming, so a
              failed publish has nowhere else to surface — without this the user
              sees a no-op and taps Confirm again. */}
          {error && <p className="text-xs text-error">{error}</p>}

          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirmOpen(false)} disabled={isSaving}>
              Back
            </Button>
            <Button onClick={() => commit()} disabled={isSaving}>
              {isSaving ? (
                <>
                  <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                  Publishing…
                </>
              ) : 'Confirm & publish'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};
