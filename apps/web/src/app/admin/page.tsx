import { AdminConsole } from "@/components/admin-shell/AdminConsole";

export const metadata = {
  title: "Admin | Alluwal Education Hub",
  robots: { index: false, follow: false },
};

export default function AdminPage() {
  return <AdminConsole />;
}
