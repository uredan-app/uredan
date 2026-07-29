import { redirect } from "next/navigation";

export default function TasksIndexPage() {
  redirect("/tasks/today");
}
