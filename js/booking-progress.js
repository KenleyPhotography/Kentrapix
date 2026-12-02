export function bookingProgress(booking) {
  const stopped = ['declined', 'cancelled'].includes(booking.status);
  const confirmed = ['confirmed', 'accepted'].includes(booking.status);
  const done = booking.delivered ? 4 : booking.sessionCompleted ? 3 : confirmed ? 2 : 1;
  return `<ol class="booking-progress${stopped ? ' is-stopped' : ''}" aria-label="Avancement de la séance">${['Demande envoyée', 'Date confirmée', 'Séance réalisée', 'Photos livrées'].map((label, index) => `<li class="${!stopped && index < done ? 'is-complete' : ''}"${!stopped && index === done - 1 ? ' aria-current="step"' : ''}><span>${index + 1}</span>${label}</li>`).join('')}</ol>`;
}

export function bookingReceipt(photographerViewed) {
  return `<div class="booking-receipt${photographerViewed ? ' is-read' : ''}" role="status">
    <span class="booking-receipt__ticks" aria-hidden="true">${photographerViewed ? '✓✓' : '✓'}</span>
    <span class="booking-receipt__text"><strong>Demande envoyée</strong><small>${photographerViewed ? 'Vue par le photographe' : 'En attente de lecture'}</small></span>
  </div>`;
}
