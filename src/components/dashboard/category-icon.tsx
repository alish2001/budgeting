import {
  Armchair,
  Baby,
  BookOpen,
  Briefcase,
  Bus,
  Car,
  Coffee,
  CreditCard,
  Dumbbell,
  Bike,
  Droplets,
  Film,
  Flame,
  Flower2,
  Fuel,
  Gamepad2,
  Gift,
  GraduationCap,
  HandHeart,
  Heart,
  HeartPulse,
  House,
  Laptop,
  LifeBuoy,
  Music,
  Palette,
  PawPrint,
  PiggyBank,
  Pill,
  Plane,
  Receipt,
  Repeat,
  Scissors,
  Shapes,
  ShieldCheck,
  Shirt,
  ShoppingBag,
  ShoppingCart,
  Smartphone,
  Sparkles,
  Star,
  Sun,
  Target,
  TreePalm,
  TrendingUp,
  Umbrella,
  Users,
  Utensils,
  Wifi,
  Wine,
  Wrench,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type { CategoryIconId } from "@/lib/category-icons";
import { cn } from "@/lib/utils";

const COMPONENTS: Record<CategoryIconId, LucideIcon> = {
  essentials: ShieldCheck,
  home: House,
  utilities: Zap,
  water: Droplets,
  heating: Flame,
  repairs: Wrench,
  furniture: Armchair,
  groceries: ShoppingCart,
  dining: Utensils,
  coffee: Coffee,
  drinks: Wine,
  car: Car,
  fuel: Fuel,
  transit: Bus,
  bike: Bike,
  travel: Plane,
  phone: Smartphone,
  internet: Wifi,
  tech: Laptop,
  subscriptions: Repeat,
  bills: Receipt,
  health: HeartPulse,
  medicine: Pill,
  fitness: Dumbbell,
  care: Scissors,
  kids: Baby,
  pets: PawPrint,
  family: Users,
  education: GraduationCap,
  books: BookOpen,
  wants: Sparkles,
  shopping: ShoppingBag,
  clothes: Shirt,
  entertainment: Film,
  games: Gamepad2,
  music: Music,
  hobbies: Palette,
  gifts: Gift,
  giving: HandHeart,
  savings: PiggyBank,
  emergency: LifeBuoy,
  investing: TrendingUp,
  retirement: TreePalm,
  goals: Target,
  debt: CreditCard,
  insurance: Umbrella,
  work: Briefcase,
  misc: Shapes,
  star: Star,
  heart: Heart,
  plants: Flower2,
  sun: Sun,
};

export function CategoryGlyph({ id, className }: { id: CategoryIconId; className?: string }) {
  const Icon = COMPONENTS[id];
  return <Icon aria-hidden="true" className={className} />;
}

/** A small square in the section's color, with its icon in it. */
export function IconTile({
  color,
  className,
  children,
}: {
  color: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-6 shrink-0 items-center justify-center rounded-md transition-colors duration-150 [&_svg]:size-3.5",
        className,
      )}
      style={{ color, background: `color-mix(in oklab, ${color} 20%, transparent)` }}
    >
      {children}
    </span>
  );
}
