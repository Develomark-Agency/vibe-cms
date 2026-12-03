import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "../../admin/components/ui/button.tsx";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../admin/components/ui/dialog.tsx";
import { Input } from "../../admin/components/ui/input.tsx";
import { Label } from "../../admin/components/ui/label.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../admin/components/ui/select.tsx";
import { Spinner } from "../../admin/components/ui/spinner.tsx";
import type { PanelHub } from "../backend.ts";

export function InviteDialog({ hub, roles, open, onOpenChange, onDone }: { hub: PanelHub, roles: string[], open: boolean, onOpenChange(open: boolean): void, onDone(): void }) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("member");
  const invite = useMutation({
    mutationFn: () => hub.invite(email.trim(), role),
    onSuccess() {
      toast.success(`Invited ${email.trim()}`);
      setEmail("");
      onOpenChange(false);
      onDone();
    }
  });
  return (
    <Dialog open={open} onOpenChange={next => {
      onOpenChange(next);
      if(!next) invite.reset();
    }}>
      <DialogContent>
        <form className="grid gap-4" onSubmit={event => {
          event.preventDefault();
          invite.mutate();
        }}>
          <DialogHeader>
            <DialogTitle>Invite a person</DialogTitle>
            <DialogDescription>They join the panel with this role the first time they sign in with this verified email. Send them the panel's address yourself.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="invite-email">Email</Label>
            <Input id="invite-email" type="email" autoFocus required value={email} onChange={e => setEmail(e.target.value)} placeholder="name@agency.com" />
          </div>
          <div className="grid gap-2">
            <Label>Hub role</Label>
            <Select items={roles.map(r => ({ value: r, label: r }))} value={role} onValueChange={value => value && setRole(value)}>
              <SelectTrigger className="w-full capitalize"><SelectValue /></SelectTrigger>
              <SelectContent>{roles.map(r => <SelectItem key={r} value={r} className="capitalize">{r}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          {invite.isError && <p className="text-sm text-destructive">{(invite.error as Error).message}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={!email.trim() || invite.isPending}>{invite.isPending && <Spinner />} Invite</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
