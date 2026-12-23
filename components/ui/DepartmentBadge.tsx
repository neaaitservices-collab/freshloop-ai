'use client';

import React from 'react';
import { Apple, Milk, Cake, Package, UtensilsCrossed, ShoppingBasket, Beer, CircleHelp } from 'lucide-react';
import { useDepartmentNames } from '@/hooks/use-department-options';
import { cn } from '@/lib/utils/cn';

interface DepartmentBadgeProps {
  department: string;
  showIcon?: boolean;
  size?: 'sm' | 'md' | 'lg';
}

const BUILT_IN_CONFIG: Record<
  string,
  { bg: string; text: string; border: string; icon: React.ComponentType<{ className?: string }> }
> = {
  PRODUCE: {
    bg: 'bg-emerald-950/70',
    text: 'text-emerald-300',
    border: 'border-emerald-500/30',
    icon: Apple,
  },
  DAIRY: {
    bg: 'bg-cyan-950/70',
    text: 'text-cyan-300',
    border: 'border-cyan-500/30',
    icon: Milk,
  },
  BAKERY: {
    bg: 'bg-amber-950/70',
    text: 'text-amber-300',
    border: 'border-amber-500/30',
    icon: Cake,
  },
  PANTRY: {
    bg: 'bg-purple-950/70',
    text: 'text-purple-300',
    border: 'border-purple-500/30',
    icon: Package,
  },
  DELI_KITCHEN: {
    bg: 'bg-orange-950/70',
    text: 'text-orange-300',
    border: 'border-orange-500/30',
    icon: UtensilsCrossed,
  },
  GROCERY: {
    bg: 'bg-sky-950/70',
    text: 'text-sky-300',
    border: 'border-sky-500/30',
    icon: ShoppingBasket,
  },
  BEER_ALCOHOL: {
    bg: 'bg-yellow-950/70',
    text: 'text-yellow-200',
    border: 'border-yellow-500/30',
    icon: Beer,
  },
  UNCATEGORIZED: {
    bg: 'bg-slate-900/80',
    text: 'text-slate-300',
    border: 'border-slate-500/30',
    icon: CircleHelp,
  },
};

function fallbackLabel(code: string): string {
  return code
    .split('_')
    .map((part) => (part ? part.charAt(0) + part.slice(1).toLowerCase() : part))
    .join(' ');
}

export const DepartmentBadge: React.FC<DepartmentBadgeProps> = ({
  department,
  showIcon = true,
  size = 'md',
}) => {
  const names = useDepartmentNames();
  const code = department.trim().toUpperCase();
  const label = names.get(code) ?? fallbackLabel(code);
  const config = BUILT_IN_CONFIG[code] ?? BUILT_IN_CONFIG.UNCATEGORIZED;
  const Icon = config.icon;

  const sizeClasses = {
    sm: 'text-[10px] px-2 py-0.5 gap-1',
    md: 'text-xs px-2.5 py-1 gap-1.5',
    lg: 'text-sm px-3 py-1.5 gap-2',
  };

  return (
    <span
      className={cn(
        'inline-flex items-center font-semibold rounded-full border shadow-sm',
        config.bg,
        config.text,
        config.border,
        sizeClasses[size]
      )}
    >
      {showIcon && <Icon className="w-3.5 h-3.5 stroke-[2.2]" />}
      <span>{label}</span>
    </span>
  );
};