import { lazy, Suspense, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { ChevronDown, KeyRound, LogOut, Mail, Shield, User, X } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { Button } from "./shadcn/button";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "./shadcn/dialog";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "./shadcn/dropdown-menu";
import { useToast } from "./ui/ToastProvider";

const AuthForm = lazy(() => import("./AuthForm").then(module => ({ default: module.AuthForm })));

export function AccountMenu() {
  const { user, logout } = useAuth();
  const { showToast } = useToast();
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState<"change_password" | "bind_email" | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const signOut = useMutation({
    mutationFn: logout,
    onError: () => showToast("退出登录失败，请重试", { tone: "error" }),
  });
  if (!user) return null;
  const admin = user.role === "admin";
  const title = dialog === "change_password" ? "修改密码" : "绑定邮箱";
  return <>
    <DropdownMenu modal={false} open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button ref={trigger} variant="secondary" className="max-w-48 rounded-full" disabled={signOut.isPending}>
          {admin ? <Shield /> : <User />}<span className="truncate">{user.displayName || user.username}</span><ChevronDown />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56" onKeyDown={event => {
        if (event.key === "Tab") setOpen(false);
      }}>
        <DropdownMenuLabel className="wrap-anywhere">
          <strong className="block text-sm text-foreground">{user.username} · {admin ? "管理员" : "普通用户"}</strong>
          {user.email || "未绑定邮箱"}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {!user.email && <DropdownMenuItem onSelect={() => setDialog("bind_email")}><Mail size={15} />绑定邮箱</DropdownMenuItem>}
        <DropdownMenuItem onSelect={() => setDialog("change_password")}><KeyRound size={15} />修改密码</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => signOut.mutate()}><LogOut size={15} />退出登录</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    {dialog && <Dialog open onOpenChange={() => setDialog(null)}>
      <DialogContent aria-describedby={undefined} className="max-w-md"
        onCloseAutoFocus={() => trigger.current?.focus()}>
        <div className="flex items-center justify-between">
          <DialogTitle className="text-lg">{title}</DialogTitle>
          <DialogClose asChild><Button variant="ghost" size="icon" aria-label="关闭"><X /></Button></DialogClose>
        </div>
        <Suspense fallback={<span role="status">加载中…</span>}>
          <AuthForm key={dialog} mode={dialog} onSuccess={() => {
            setDialog(null);
            showToast(dialog === "bind_email" ? "邮箱已绑定" : "密码已修改", { tone: "success" });
          }} />
        </Suspense>
        {dialog === "change_password" && !user.email && <Button variant="outline" onClick={() => setDialog("bind_email")}>先绑定安全邮箱</Button>}
      </DialogContent>
    </Dialog>}
  </>;
}
