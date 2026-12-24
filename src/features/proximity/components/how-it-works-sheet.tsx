import { useState } from 'react';
import {
  Bell, Info, Lock, type LucideIcon, SlidersHorizontal, Users,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Dialog, DialogClose, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

import { PLAIN_BUTTON } from './common';
import { SheetContent } from './sheet';

const POINTS: { icon: LucideIcon; text: string }[] = [
  {
    icon: Users,
    text: 'Only mutual follows take part: people you follow who follow you back and linked their chat key.',
  },
  {
    icon: Lock,
    text: 'Your browser works out the area you are in and sends each friend only that area, encrypted for them. Your exact location never leaves this device.',
  },
  {
    icon: Bell,
    text: 'Your browser compares friends’ areas with yours. When someone is in the same area while chat is unlocked, you get an alert.',
  },
  {
    icon: SlidersHorizontal,
    text: 'Choose how much friends see, and show some friends more or less. Turn sharing off at any time and friends stop seeing your area.',
  },
];

/** The link at the bottom of the page, and the sheet it opens. */
export const HowItWorks = () => {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        className={cn(
          PLAIN_BUTTON,
          'mx-auto mt-6 flex items-center gap-1.5 px-2 py-1 text-[13px] text-muted-foreground hover:text-foreground',
        )}
      >
        <Info size={15} aria-hidden />
        How Friends nearby works
      </DialogTrigger>
      <SheetContent aria-describedby={undefined}>
        <DialogTitle>How Friends nearby works</DialogTitle>
        <ul className="flex flex-col gap-4">
          {POINTS.map(({ icon: Icon, text }) => (
            <li key={text} className="flex gap-3">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-muted/60 text-foreground" aria-hidden>
                <Icon size={16} />
              </span>
              <p className="text-sm leading-5 text-muted-foreground">{text}</p>
            </li>
          ))}
        </ul>
        <DialogClose asChild>
          <Button className="h-10 rounded-full bg-[#1161FE] font-semibold normal-case tracking-normal text-white hover:bg-[#1161FE]/90">
            Got it
          </Button>
        </DialogClose>
      </SheetContent>
    </Dialog>
  );
};
