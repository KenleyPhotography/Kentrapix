import { z } from 'zod';

export const professionSchema = z.enum(['photographer', 'graphic_designer']);
export const PHOTO_CATEGORIES = ['Studio', 'Outdoor', 'Événement', 'Graduation', 'Mariage'];
export const GRAPHIC_CATEGORIES = ['Identité visuelle', 'Logo', 'Affiche et flyer', 'Réseaux sociaux', 'Packaging', 'Édition', 'Illustration'];
export const portfolioCategories = profession => profession === 'graphic_designer' ? GRAPHIC_CATEGORIES : PHOTO_CATEGORIES;
