import { query } from '../db.js';

// Only contact information deliberately published by the photographer is returned.
export async function bookingContact(staff, { date, time, name, sessionType }) {
  const [profile] = await query('SELECT public_phone, public_email FROM photographer_profiles WHERE staff_id = ?', [staff.id]);
  const digits = String(profile?.public_phone || '').replace(/\D/g, '');
  const phone = digits.length === 8 ? '509' + digits : digits;
  const text = `Bonjour ${staff.sender_name || staff.name}, je viens de demander une séance le ${date} à ${time} sur KentraPix. Je suis ${name}. Type : ${sessionType}.`;
  return {
    name: staff.sender_name || staff.name,
    whatsapp: phone.length >= 8 ? 'https://wa.me/' + phone + '?text=' + encodeURIComponent(text) : '',
    email: profile?.public_email ? 'mailto:' + profile.public_email + '?subject=' + encodeURIComponent('Ma demande de séance KentraPix') + '&body=' + encodeURIComponent(text) : '',
  };
}
