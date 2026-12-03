import { Badge } from "../../admin/components/ui/badge.tsx";

export function RoleBadge({ role }: { role: string }) {
  if(role === "owner") return <Badge>Owner</Badge>;
  if(role === "admin") return <Badge>Admin</Badge>;
  if(role === "member") return <Badge variant="secondary">Member</Badge>;
  return <Badge variant="outline" className="capitalize">{role}</Badge>;
}
