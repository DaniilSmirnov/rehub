export const isOriginGroup = (groupClass?: string): groupClass is 'bookable' | 'standard' =>
  groupClass === 'bookable' || groupClass === 'standard'
