import {
  ArrowLeftRight,
  Bell,
  Bike,
  BookOpen,
  Boxes,
  Building2,
  CalendarClock,
  CalendarDays,
  Camera,
  ChartColumn,
  Clock,
  CreditCard,
  FileChartColumn,
  Gauge,
  Globe,
  HandCoins,
  Handshake,
  IdCard,
  LayoutDashboard,
  MonitorSmartphone,
  NotebookPen,
  Printer,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Store,
  Tag,
  TrendingUp,
  Trophy,
  Truck,
  UserCog,
  Users,
  Wallet,
  Wrench,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { MotoboyIcon } from "@/components/icons/motoboy-icon";
import type { UserRole } from "@/generated/prisma/enums";
import {
  canManageConvenios,
  canManageBrMobile,
  canManageDisplays,
  canManageCreditoEficaz,
  canManageEmployeeLedger,
  canManageFiado,
  canManageFlashDeals,
  canManageProducts,
  canManageProtecaoEficaz,
  canManageRepairOrders,
  canManageSettings,
  canManageStock,
  canReceivePushNotifications,
  canSell,
  canViewAttendancePanel,
  canViewDashboard,
  canViewReports,
  isStockCollaborator,
} from "@/lib/permissions";

/** Grupos do menu, na ordem em que aparecem. "principal" fica sempre à vista, sem título. */
export const NAV_GROUPS = [
  { id: "principal", label: "Principal" },
  { id: "atendimento", label: "Atendimento" },
  { id: "produtos", label: "Produtos" },
  { id: "financeiro", label: "Financeiro" },
  { id: "equipe", label: "Equipe" },
  { id: "configuracoes", label: "Configurações" },
] as const;

export type NavGroupId = (typeof NAV_GROUPS)[number]["id"];

export type NavItem = {
  label: string;
  href: string;
  group: NavGroupId;
  icon: LucideIcon;
  /** Módulos ainda não implementados aparecem marcados como "em breve". */
  available: boolean;
  /** Se ausente, o item é visível para todos os papéis. */
  visibleTo?: (role: UserRole) => boolean;
  /** Botão de cor fixa (azul, amarelo e verde da bandeira). Só para estes três: destacar vários não destaca nenhum. */
  tone?: "blue" | "yellow" | "green";
};

export const NAV_ITEMS: NavItem[] = [
  { label: "Dashboard", href: "/dashboard", available: true, group: "principal", icon: LayoutDashboard, visibleTo: canViewDashboard },
  { label: "PDV", href: "/pdv", available: true, group: "principal", icon: ShoppingCart, visibleTo: canSell },
  { label: "Caixa", href: "/caixa", available: true, group: "principal", icon: Wallet, visibleTo: canSell },
  { label: "Vendas", href: "/vendas", available: true, group: "principal", icon: ChartColumn, visibleTo: canSell },
  { label: "Troca", href: "/vendas/buscar", available: true, group: "principal", icon: ArrowLeftRight, visibleTo: canSell },
  { label: "Pedidos online", href: "/pedidos", available: true, group: "principal", icon: ShoppingBag, visibleTo: canSell },
  // Sem `visibleTo`: o colaborador lança o que pegou de qualquer login da loja (igual ao Ponto).
  { label: "Lançamentos", href: "/lancamentos", available: true, group: "equipe", icon: NotebookPen },
  { label: "Produtos", href: "/produtos", available: true, group: "produtos", icon: Tag, visibleTo: canManageProducts },
  { label: "Estoque", href: "/estoque", available: true, group: "principal", icon: Boxes, visibleTo: canManageStock },
  { label: "Ponto", href: "/ponto", available: true, group: "principal", icon: Clock },
  {
    label: "Assistência Técnica",
    href: "/assistencia-tecnica",
    available: true, group: "principal", icon: Wrench,
    visibleTo: canManageRepairOrders,
    tone: "blue",
  },
  {
    label: "Expositores",
    href: "/expositores",
    available: true, group: "principal", icon: Store,
    visibleTo: canManageDisplays,
    tone: "yellow",
  },
  {
    label: "Motoboys",
    href: "/br-mobile",
    available: true, group: "principal", icon: MotoboyIcon,
    visibleTo: canManageBrMobile,
    tone: "green",
  },
  {
    label: "Painel de Ponto",
    href: "/ponto/painel",
    available: true, group: "equipe", icon: CalendarClock,
    visibleTo: canViewAttendancePanel,
  },
  { label: "Clientes", href: "/clientes", available: true, group: "atendimento", icon: Users },
  { label: "Fornecedores", href: "/fornecedores", available: true, group: "produtos", icon: Truck, visibleTo: canManageProducts },
  {
    label: "Ranking de Comissão",
    href: "/colaboradores/ranking-comissao",
    available: true, group: "equipe", icon: Trophy,
    visibleTo: canManageEmployeeLedger,
  },
  { label: "Relatórios", href: "/relatorios", available: true, group: "financeiro", icon: FileChartColumn, visibleTo: canViewReports },
  { label: "Analytics", href: "/analytics", available: true, group: "financeiro", icon: TrendingUp, visibleTo: canViewReports },
  { label: "Usuários", href: "/usuarios", available: true, group: "equipe", icon: UserCog, visibleTo: canManageSettings },
  {
    label: "Colaboradores",
    href: "/colaboradores",
    available: true, group: "equipe", icon: IdCard,
    visibleTo: canManageEmployeeLedger,
  },
  {
    label: "Convênios",
    href: "/convenios",
    available: true, group: "atendimento", icon: Handshake,
    visibleTo: canManageConvenios,
  },
  {
    label: "Proteção Eficaz",
    href: "/protecao-eficaz",
    available: true, group: "atendimento", icon: ShieldCheck,
    visibleTo: canManageProtecaoEficaz,
  },
  {
    label: "Crédito Eficaz",
    href: "/credito-eficaz",
    available: true, group: "financeiro", icon: CreditCard,
    visibleTo: canManageCreditoEficaz,
  },
  { label: "Fiado", href: "/fiado", available: true, group: "financeiro", icon: HandCoins, visibleTo: canManageFiado },
  { label: "Dispositivos", href: "/dispositivos", available: true, group: "configuracoes", icon: MonitorSmartphone, visibleTo: canManageSettings },
  {
    label: "Notificações no celular",
    href: "/configuracoes/notificacoes",
    available: true, group: "configuracoes", icon: Bell,
    visibleTo: canReceivePushNotifications,
  },
  {
    label: "Plano e uso",
    href: "/configuracoes/plano",
    available: true, group: "configuracoes", icon: Gauge,
    visibleTo: canManageSettings,
  },
  {
    label: "Catálogo online",
    href: "/configuracoes/catalogo",
    available: true, group: "configuracoes", icon: BookOpen,
    visibleTo: canManageSettings,
  },
  {
    label: "Oferta Relâmpago",
    href: "/configuracoes/oferta-relampago",
    available: true, group: "produtos", icon: Zap,
    visibleTo: canManageFlashDeals,
  },
  {
    label: "Entrega e retirada",
    href: "/configuracoes/entrega",
    available: true, group: "configuracoes", icon: Bike,
    visibleTo: canManageSettings,
  },
  {
    label: "Domínio próprio",
    href: "/configuracoes/dominio",
    available: true, group: "configuracoes", icon: Globe,
    visibleTo: canManageSettings,
  },
  {
    label: "Loja: horário e políticas",
    href: "/configuracoes/loja",
    available: true, group: "configuracoes", icon: CalendarDays,
    visibleTo: canManageSettings,
  },
  {
    label: "PDV: impressão",
    href: "/configuracoes/pdv",
    available: true, group: "configuracoes", icon: Printer,
    visibleTo: canManageSettings,
  },
  {
    label: "Configurações da empresa",
    href: "/configuracoes/empresa",
    available: true, group: "configuracoes", icon: Building2,
    visibleTo: canManageSettings,
  },
];

/** Não é um item da lista geral: esse papel só enxerga essas telas, nunca o resto do painel. */
const STOCK_COLLABORATOR_ITEMS: NavItem[] = [
  { label: "Estoque (fotos)", href: "/colaborador-estoque", available: true, group: "principal", icon: Camera },
  { label: "Ponto", href: "/ponto", available: true, group: "principal", icon: Clock },
  { label: "Lançamentos", href: "/lancamentos", available: true, group: "equipe", icon: NotebookPen },
];

export function navItemsForRole(role: UserRole) {
  if (isStockCollaborator(role)) return STOCK_COLLABORATOR_ITEMS;
  return NAV_ITEMS.filter((item) => !item.visibleTo || item.visibleTo(role));
}

/**
 * Item do menu correspondente à página aberta. Vence o endereço mais
 * específico: em `/vendas/buscar` só "Troca" fica marcada, não "Vendas" junto.
 */
export function activeNavHref(items: NavItem[], pathname: string): string | null {
  return items
    .filter((item) => pathname === item.href || pathname.startsWith(`${item.href}/`))
    .reduce<string | null>(
      (best, item) => (best === null || item.href.length > best.length ? item.href : best),
      null
    );
}

/** Até este total o menu inteiro cabe na tela: esconder em grupos só somaria cliques. */
const FLAT_MENU_LIMIT = 12;

/** Menu do perfil já separado em grupos (sem os vazios). `flat` = mostrar tudo aberto. */
export function navGroupsForRole(role: UserRole) {
  const items = navItemsForRole(role);
  return {
    items,
    flat: items.length <= FLAT_MENU_LIMIT,
    groups: NAV_GROUPS.map((group) => ({
      ...group,
      items: items.filter((item) => item.group === group.id),
    })).filter((group) => group.items.length > 0),
  };
}
