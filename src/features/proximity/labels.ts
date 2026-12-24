import type { Level, MatchLevel } from './protocol/levels';

/**
 * Words only, with no engine behind them: the profile and the chat list show
 * these too, and must not load what friends nearby matches with.
 */

export type NearbyLevel = Exclude<MatchLevel, 'none'>;

/** Where a match puts a friend: "Bob is in your city" in a notice, "In your city" on the screen. */
export const MATCH_PLACE: Record<NearbyLevel, string> = {
  country: 'in your country',
  city: 'in your city',
  neighborhood: 'in your neighborhood',
};

export const LEVEL_LABEL: Record<Level, string> = {
  off: 'Off',
  country: 'Country',
  city: 'City',
  neighborhood: 'Neighborhood',
};

/** What one friend gets, as their chip says it. */
export const FRIEND_LEVEL_LABEL: Record<Level, string> = { ...LEVEL_LABEL, off: 'Nothing' };

/** In a sentence: "Sharing your city", "Everyone else sees your city". */
export const LEVEL_NOUN: Record<Level, string> = {
  off: 'nothing',
  country: 'your country',
  city: 'your city',
  neighborhood: 'your neighborhood',
};

/** After "Everyone else sees …": which way a friend's own level can go. */
export const PICK_HINT: Record<Level, string> = {
  off: 'Pick a friend to show them more.',
  country: 'Pick a friend to show them more or less.',
  city: 'Pick a friend to show them more or less.',
  neighborhood: 'Pick a friend to show them less.',
};

/** One line per level in the friend's level picker. */
export const LEVEL_HINT: Record<Level, string> = {
  // A match is cut to what we share, so it hides them from us too.
  off: 'You won’t see each other nearby',
  country: 'Only the country',
  city: 'An area about 20 km across',
  neighborhood: 'An area about 2 km across',
};

/** Under the level control: how big the area is, then what friends learn. */
export const LEVEL_AREA: Record<Level, { lead: string; rest: string }> = {
  off: {
    lead: 'Nothing by default.',
    rest: 'Only friends you pick below see your area.',
  },
  country: {
    lead: 'Only the country.',
    rest: 'Friends see which country you are in, nothing closer.',
  },
  city: {
    lead: 'An area about 20 km across.',
    rest: 'Friends see your city, never your street or exact spot.',
  },
  neighborhood: {
    lead: 'An area about 2 km across.',
    rest: 'Friends see your neighborhood, never your street or exact spot.',
  },
};
