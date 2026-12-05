const bookingEvents = new EventTarget();

export function publishCalendlyBooking(title: string | undefined) {
  bookingEvents.dispatchEvent(new CustomEvent("booking", { detail: title }));
}

export function subscribeToCalendlyBooking(listener: (title: string | undefined) => void) {
  const onBooking: EventListener = event => listener((event as CustomEvent<string | undefined>).detail);
  bookingEvents.addEventListener("booking", onBooking);
  return () => bookingEvents.removeEventListener("booking", onBooking);
}
