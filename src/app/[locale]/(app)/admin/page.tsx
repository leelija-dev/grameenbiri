import { redirect } from "next/navigation";

/** /admin index - land on the users list (the default admin surface). */
export default function AdminIndexPage() {
  redirect("/admin/users");
}
