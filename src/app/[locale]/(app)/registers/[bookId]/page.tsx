import { redirect } from "next/navigation";

/** Books no longer exist: /registers/{bookId} lands on the agent list. */
export default function BookRedirect() {
  redirect("/agents");
}
