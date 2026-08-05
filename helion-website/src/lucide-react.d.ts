declare module "lucide-react" {
  import { FC, SVGProps } from "react";
  
  export interface LucideProps extends SVGProps<SVGSVGElement> {
    size?: string | number;
    strokeWidth?: string | number;
    absoluteStrokeWidth?: boolean;
  }
  
  export type LucideIcon = FC<LucideProps>;
  
  export const Terminal: LucideIcon;
  export const Github: LucideIcon;
  export const Twitter: LucideIcon;
  export const Menu: LucideIcon;
  export const X: LucideIcon;
  export const ArrowRight: LucideIcon;
  export const Zap: LucideIcon;
  export const Shield: LucideIcon;
  export const Layers: LucideIcon;
  export const GitBranch: LucideIcon;
  export const Brain: LucideIcon;
  export const Plug: LucideIcon;
  export const FileText: LucideIcon;
  export const Lock: LucideIcon;
  export const Cpu: LucideIcon;
  export const Globe: LucideIcon;
  export const Code2: LucideIcon;
  export const Play: LucideIcon;
  export const Copy: LucideIcon;
  export const Check: LucideIcon;
  export const BookOpen: LucideIcon;
  export const Settings: LucideIcon;
}
