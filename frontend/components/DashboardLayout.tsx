import DemoBanner from "./DemoBanner";
import Header from "./Header";
import NotificationBell from "./NotificationBell";
import Sidebar, { SidebarLink } from "./Sidebar";

interface DashboardLayoutProps {
  role: string;
  title: string;
  links: SidebarLink[];
  children: React.ReactNode;
}

export default function DashboardLayout({
  role,
  title,
  links,
  children,
}: DashboardLayoutProps) {
  return (
    <div className="flex min-h-screen bg-page">
      <Sidebar role={role} links={links} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Header title={title} role={role} links={links} />
        <DemoBanner />
        {/* Extra bottom padding keeps page footers (e.g. wizard Next)
            clear of the fixed notification bell at bottom-right. */}
        <main className="min-w-0 flex-1 px-4 pt-6 pb-24 sm:px-6 sm:pt-8 sm:pb-28">
          <div className="mx-auto w-full min-w-0 max-w-screen-2xl">{children}</div>
        </main>
      </div>
      <NotificationBell />
    </div>
  );
}
