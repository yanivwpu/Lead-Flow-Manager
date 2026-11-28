export type NetworkProfile = {displayName:string;brokerage:string;country:string;region:string;city:string};
export function resolveNetworkProfileDefaults(input:{displayName?:unknown;accountName?:unknown;businessName?:unknown;country?:unknown;marketArea?:unknown}):NetworkProfile {
  const clean=(v:unknown)=>typeof v==="string"&&v.trim().length<=120?v.trim():"";
  const country=clean(input.country);
  // Market area is free-form, not a structured address. Only reuse an unambiguous
  // three-part location when its final component matches the saved country.
  const parts=clean(input.marketArea).split(",").map(v=>v.trim());
  const exact=parts.length===3&&parts.every(Boolean)&&!!country&&parts[2].toLowerCase()===country.toLowerCase()&&!/[;|\n]/.test(clean(input.marketArea));
  return {displayName:clean(input.displayName)||clean(input.accountName),brokerage:clean(input.businessName),country,region:exact?parts[1]:"",city:exact?parts[0]:""};
}
