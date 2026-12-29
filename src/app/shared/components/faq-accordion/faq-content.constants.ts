import { FaqAccordionItem } from './faq-accordion.component';

export const TRENDSTARZ_FAQ_ITEMS: FaqAccordionItem[] = [
  {
    question: 'What is TrendStarz and how does it verify creators?',
    answer: 'TrendStarz is a creator campaign platform connecting brands with influencers and photo/videographers across India. A profile gets the Verified badge only after the TrendStarz team reviews and approves it, and its email and mobile number have been verified.'
  },
  {
    question: 'Who can join TrendStarz?',
    answer: 'Influencers, brands, photographers, videographers, models, and content creators can join TrendStarz and work on professional campaigns.'
  },
  {
    question: 'Is TrendStarz free to use for creators and brands?',
    answer: 'Yes. Creating an account is free for creators and brands. Optional Premium plans add extras such as higher daily limits and a chance to be featured on the homepage.'
  },
  {
    question: 'How does TrendStarz keep brand payments safe?',
    answer: 'For paid campaigns, brands pay through TrendStarz. The payment is held until the brand approves the creator\'s submitted work, and only then released to the creator. If there is a dispute, the payout is paused while our team reviews it.'
  },
  {
    question: 'How do influencers receive payouts?',
    answer: 'Submit your post link in TrendStarz. Once the host approves it, or their review time passes with no issue raised, the campaign is completed and TrendStarz sends the agreed amount to the UPI ID on your profile. You can follow every payout on your Transactions page.'
  },
  {
    question: 'What does TrendStarz do in product (barter) and location-visit campaigns?',
    answer: 'TrendStarz connects you, tracks the shipping or visit date, and tracks the post link the creator submits (with the host review and no-show rules). The product itself (its quality and delivery) or the visit, and the content the creator posts, are between the host and the creator — TrendStarz isn\'t responsible for them.'
  },
  {
    question: 'What campaign types are there?',
    answer: 'Four. Paid: the host pays the creator through TrendStarz. Product + Paid: the host sends a product and also pays a cash amount through TrendStarz. Barter (product only): the host sends a product in exchange for a post, with no cash. Location visit: the creator visits the host\'s store, café or venue, and the visit completes the campaign. TrendStarz charges a commission only on cash paid through it; barter and location visits have no campaign fee for now.'
  },
  {
    question: 'Can Free brands run barter or location campaigns?',
    answer: 'No. On the Free plan a brand can run paid campaigns. Product + Paid, barter and location-visit campaigns need Premium, which also allows more campaigns each month, with a limit on how many of them can be barter or location. The current limits for each plan are shown on the Premium page.'
  },
  {
    question: 'Can Free creators accept barter or location invites?',
    answer: 'Yes. Every creator, on Free or Premium, can accept paid, Product + Paid, barter and location invites. What changes is how many invites you can receive each month: Premium creators can receive more. The monthly limit covers all campaign types together, and an invite you accept but don\'t post for still uses that month\'s slot.'
  },
  {
    question: 'How do brands use TrendStarz?',
    answer: 'Brands can post campaigns, discover creators, review profiles, and connect with influencers for promotions.'
  },
  {
    question: 'How do influencers benefit from TrendStarz?',
    answer: 'Influencers can showcase their profiles, apply to campaigns, connect with brands, and collaborate with photographers and creators.'
  },
  {
    question: 'Who can send a campaign invite?',
    answer: 'Brands send campaigns to influencers and photographers. Photographers can send campaigns to influencers (for example for a shoot), and influencers can send campaigns to photographers or videographers. Each invite shows who it is from. A TrendStarz campaign invitation is not an Instagram native Collab post invitation: you create the content as per the brief and deliver or post it as agreed.'
  },
  {
    question: 'Are campaigns verified?',
    answer: 'Campaigns are reviewed by the TrendStarz admin team before being published to improve trust and reduce spam.'
  },
  {
    question: 'Can small influencers join?',
    answer: 'Yes. TrendStarz supports nano, micro, and emerging creators, not just celebrity influencers.'
  },
  {
    question: 'Is TrendStarz available only in India?',
    answer: 'Currently, TrendStarz is focused on creators and brands across India.'
  },
  {
    question: 'How do I get started?',
    answer: 'Simply create an account, complete your profile, and start exploring campaigns.'
  },
  {
    question: 'How do campaigns get approved?',
    answer: 'Campaigns submitted on TrendStarz are reviewed by the admin team before being published. This helps maintain quality, reduce spam, and improve trust across the platform.'
  },
  // {
  //   question: 'Can agencies join TrendStarz?',
  //   answer: 'Agency onboarding is currently under consideration. TrendStarz is initially focused on direct collaborations between brands, influencers, photographers, and creators.',
  //   label: 'Planned'
  // },
  // {
  //   question: 'How does creator verification work?',
  //   answer: 'Creator verification features are planned to help brands identify authentic creators and improve collaboration trust. More verification options will be introduced in future updates.',
  //   label: 'Coming Soon'
  // },
  // {
  //   question: 'Can creators chat directly on the platform?',
  //   answer: 'Direct messaging and in-platform chat features are planned for future releases. Currently, collaborations and applications are managed through platform workflows.',
  //   label: 'In Development'
  // },
  // {
  //   question: 'Is there a mobile app for TrendStarz?',
  //   answer: 'TrendStarz is currently available as a web platform. Mobile app support for Android and iOS is planned in future phases.',
  //   label: 'Coming Soon'
  // },
  {
    question: 'How does TrendStarz handle fake users or spam?',
    answer: 'TrendStarz reviews campaigns to help reduce spam and keep the platform safe. Additional moderation and verification systems will continue improving over time.'
  },
  {
    question: 'Does TrendStarz support paid campaigns?',
    answer: 'Yes. Brands can run paid campaigns today. Payments go through TrendStarz and are released to the creator once the brand approves the work.'
  },
  {
    question: 'Can small creators get opportunities?',
    answer: 'Absolutely. TrendStarz is designed to support emerging, nano, and micro creators, not only large influencers.'
  },
  {
    question: 'Will TrendStarz support regional creators?',
    answer: 'Yes. TrendStarz aims to support creators across different regions, languages, and content categories in India.'
  }
];

/** Home page shows these five, in this order (full list lives on /faqs). */
const HOME_FAQ_QUESTIONS = [
  'What is TrendStarz and how does it verify creators?',
  'Who can join TrendStarz?',
  'Is TrendStarz free to use for creators and brands?',
  'How does TrendStarz keep brand payments safe?',
  'How do influencers receive payouts?',
];

export const HOME_FAQ_ITEMS: FaqAccordionItem[] = HOME_FAQ_QUESTIONS
  .map((q) => TRENDSTARZ_FAQ_ITEMS.find((item) => item.question === q))
  .filter((item): item is FaqAccordionItem => !!item);
