import { CircleHelp } from 'lucide-react';
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog';

export const RoomGuide = () => (
  <Dialog>
    <DialogTrigger type="button" className="chat-guide-trigger" aria-label="How to join a room">
      <CircleHelp size={17} aria-hidden />
      <span>How to join</span>
    </DialogTrigger>
    <DialogContent className="chat-dialog chat-guide max-w-md">
      <DialogHeader>
        <DialogTitle>Join a room</DialogTitle>
        <DialogDescription>Here’s how it works with #MUSIC.</DialogDescription>
      </DialogHeader>
      <img src="/manifesto/chat.webp" alt="" />
      <ol>
        <li>
          <strong>Find your people</strong>
          Search for #MUSIC and open its room.
        </li>
        <li>
          <strong>Check your access</strong>
          Connect your in-app wallet on this device. To join, it needs to hold
          enough #MUSIC to meet the room’s minimum.
        </li>
        <li>
          <strong>Say hello</strong>
          Link your chat key if prompted, then unlock chat. Ask what everyone’s listening to.
        </li>
      </ol>
      <p>Prefer a direct message? You don’t need a community token.</p>
    </DialogContent>
  </Dialog>
);
