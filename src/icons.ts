"use client";

// lucide-react ships no "use client" directive, so icons imported in Server
// Components are plain functions and fail to serialize when passed as props
// (e.g. SidebarNavItem.icon) into client components. Re-exporting them from
// a client module turns each export into a client reference, which crosses
// the RSC boundary legally.
//
// This is the single registry for icon *props* fed from Server Components
// into `@/components` client components. Icons used inside client components
// may import `lucide-react` directly. Icons rendered as *children* of a client
// component from a Server Component are fine too — only props carry function
// references across the boundary.
export {
  ActivityIcon,
  AlertTriangleIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  BanknoteIcon,
  BarChart3Icon,
  BellIcon,
  BuildingIcon,
  CalendarDaysIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronsLeftIcon,
  ChevronsRightIcon,
  CircleAlertIcon,
  BoxesIcon,
  ClipboardListIcon,
  ClockIcon,
  CoinsIcon,
  CreditCardIcon,
  CrownIcon,
  FileIcon,
  FileTextIcon,
  FlagIcon,
  GlobeIcon,
  HandshakeIcon,
  HomeIcon,
  InfoIcon,
  KeyRoundIcon,
  LayoutDashboardIcon,
  LayoutGridIcon,
  LinkIcon,
  LockIcon,
  LogOutIcon,
  MapPinIcon,
  MegaphoneIcon,
  MenuIcon,
  MoreHorizontalIcon,
  PaletteIcon,
  PanelLeftIcon,
  PackageIcon,
  PlusCircleIcon,
  PlusIcon,
  RadioIcon,
  ScanFaceIcon,
  ScrollTextIcon,
  SearchIcon,
  SettingsIcon,
  ShieldCheckIcon,
  ShieldIcon,
  StarIcon,
  TicketIcon,
  ToggleLeftIcon,
  UserIcon,
  UserPlusIcon,
  UsersIcon,
  UsersRoundIcon,
  WalletIcon,
  XCircleIcon,
  XIcon,
  ZapIcon,
} from "lucide-react";
