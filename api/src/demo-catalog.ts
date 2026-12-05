// Fictional DEMO advertisers for the /demo chat (a general-purpose, last-mile assistant). Every brand here is made up and
// labelled "(demo advertiser)"; each listing lands on /demo/landing/<slug>, a page on our own preview domain that says it is
// a demo listing. Testnet only: they are funded with small capped top-ups from the sim wallet (see scripts/sim-agents.ts).
// Keep descriptions focused: the hashed bag-of-words ranker scores by word overlap, so long padding lowers relevance.
export type DemoCategory = "travel" | "food" | "fitness" | "finance" | "shopping" | "education" | "home" | "health" | "fashion" | "pets" | "entertainment" | "careers" | "tech";
export const DEMO_CATEGORIES: DemoCategory[] = ["travel", "food", "fitness", "finance", "shopping", "education", "home", "health", "fashion", "pets", "entertainment", "careers", "tech"];
export interface DemoListing { slug: string; name: string; description: string; tags: string[] }
export interface DemoAdvertiser { id: string; name: string; category: DemoCategory; listings: DemoListing[] }

export const DEMO_ADVERTISERS: DemoAdvertiser[] = [
  { id: "adv:demo-travel", name: "Demo Travel Co. (demo advertiser)", category: "travel", listings: [
    { slug: "travel-city-breaks", name: "Demo Travel Co. city break holidays", description: "Travel city break holidays in Europe: Lisbon, Porto, Barcelona, Rome and Paris. Cheap flights, hotels and apartments, weekend trips and holiday packages.", tags: ["travel", "holiday", "trip", "vacation", "lisbon", "portugal", "hotel", "flights"] },
    { slug: "travel-tours", name: "Demo Travel Co. tours and things to do", description: "Travel guides, walking tours, food tours and day trips: things to do and see on holiday in Lisbon, Sintra, Porto, Madrid and other cities.", tags: ["travel", "tours", "sightseeing", "itinerary", "holiday"] } ] },
  { id: "adv:demo-kitchen", name: "Demo Kitchen Co. (demo advertiser)", category: "food", listings: [
    { slug: "food-protein-meal-plans", name: "Demo Kitchen Co. high-protein meal plans", description: "Food: cheap high protein meal plans and budget recipes. Weekly meal prep with chicken, eggs, lentils, beans, tofu and Greek yoghurt, with shopping lists and macros.", tags: ["food", "meal", "plan", "protein", "recipes", "budget", "cheap", "nutrition"] },
    { slug: "food-recipe-boxes", name: "Demo Kitchen Co. recipe boxes", description: "Food delivery: recipe boxes and meal kits with fresh ingredients, healthy dinners, vegetarian recipes and family meals delivered weekly.", tags: ["food", "recipes", "meal", "kit", "delivery", "cooking", "dinner"] } ] },
  { id: "adv:demo-fit", name: "Demo Fit Co. (demo advertiser)", category: "fitness", listings: [
    { slug: "fitness-strength-plans", name: "Demo Fit Co. workout plans", description: "Fitness: home workout and gym strength training plans for beginners. Build muscle, lose weight, bodyweight exercises, dumbbells and weekly workout programs.", tags: ["fitness", "workout", "gym", "exercise", "training", "muscle"] },
    { slug: "fitness-running", name: "Demo Fit Co. running coach", description: "Fitness: running plans from couch to 5k, 10k and half marathon, with a running coach, pace guides and stretching routines.", tags: ["fitness", "running", "run", "5k", "marathon", "cardio"] } ] },
  { id: "adv:demo-money", name: "Demo Money Co. (demo advertiser)", category: "finance", listings: [
    { slug: "finance-budgeting", name: "Demo Money Co. budgeting app", description: "Finance: budgeting app to track spending, save money, set savings goals, pay off debt and manage bills and personal money.", tags: ["finance", "budget", "money", "savings", "debt", "spending"] },
    { slug: "finance-investing", name: "Demo Money Co. beginner investing", description: "Finance: beginner investing in index funds, ETFs, pensions and stocks and shares ISA; compare savings accounts and interest rates.", tags: ["finance", "investing", "invest", "isa", "pension", "stocks", "etf"] } ] },
  { id: "adv:demo-techstore", name: "Demo Tech Store (demo advertiser)", category: "shopping", listings: [
    { slug: "shopping-student-laptops", name: "Demo Tech Store student laptops", description: "Shopping: laptops for students at student discount prices. Lightweight laptop deals for university and school, Windows, Chromebook and MacBook, long battery life.", tags: ["shopping", "laptop", "laptops", "student", "notebook", "computer", "deals"] },
    { slug: "shopping-phones-audio", name: "Demo Tech Store phones and headphones", description: "Shopping: smartphone, tablet, headphones and earbuds deals; compare phones, buy refurbished and trade in your old phone.", tags: ["shopping", "phone", "smartphone", "headphones", "tablet", "electronics"] } ] },
  { id: "adv:demo-lingo", name: "Demo Lingo Co. (demo advertiser)", category: "education", listings: [
    { slug: "education-learn-spanish", name: "Demo Lingo Co. learn Spanish", description: "Education: learn Spanish online with native tutors, daily lessons, vocabulary, grammar and conversation practice for beginners. Also French, German and Italian language courses.", tags: ["education", "learn", "spanish", "language", "lessons", "tutor", "course"] },
    { slug: "education-online-courses", name: "Demo Lingo Co. online courses", description: "Education: online courses and exam prep, study skills, maths and science tutoring for students, certificates and learning at your own pace.", tags: ["education", "learn", "course", "study", "tutoring", "exam", "student"] } ] },
  { id: "adv:demo-home", name: "Demo Home Co. (demo advertiser)", category: "home", listings: [
    { slug: "home-furniture", name: "Demo Home Co. furniture and decor", description: "Home: furniture, sofas, beds, storage and home decor ideas for small flats; interior design and DIY home improvement.", tags: ["home", "furniture", "decor", "interior", "diy", "sofa"] },
    { slug: "home-services", name: "Demo Home Co. cleaning and repairs", description: "Home services: book cleaners, plumbers, electricians and handyman repairs; moving house help and garden maintenance.", tags: ["home", "cleaning", "repairs", "plumber", "handyman", "moving"] } ] },
  { id: "adv:demo-wellness", name: "Demo Wellness Info (demo advertiser)", category: "health", listings: [
    { slug: "health-sleep-wellbeing", name: "Demo Wellness Info sleep and wellbeing", description: "Health information: sleep tips, stress, mindfulness and meditation guides, and general wellbeing habits. Information only, not medical advice; see a doctor for symptoms.", tags: ["health", "sleep", "stress", "wellbeing", "meditation", "mindfulness"] },
    { slug: "health-find-care", name: "Demo Wellness Info finding care", description: "Health information: how to find a GP, pharmacy, dentist or optician near you and what to ask at an appointment. Information only, not medical advice.", tags: ["health", "doctor", "gp", "pharmacy", "dentist", "appointment"] } ] },
  { id: "adv:demo-style", name: "Demo Style Co. (demo advertiser)", category: "fashion", listings: [
    { slug: "fashion-clothing", name: "Demo Style Co. clothing and shoes", description: "Fashion: clothes, shoes, trainers, jackets and dresses; outfit ideas, wardrobe basics and seasonal sales.", tags: ["fashion", "clothes", "clothing", "shoes", "outfit", "style"] } ] },
  { id: "adv:demo-pets", name: "Demo Pets Co. (demo advertiser)", category: "pets", listings: [
    { slug: "pets-care", name: "Demo Pets Co. pet care", description: "Pets: dog and cat food, puppy training, pet insurance information, grooming, toys and vet appointment reminders.", tags: ["pets", "dog", "cat", "puppy", "pet", "vet"] } ] },
  { id: "adv:demo-reads", name: "Demo Reads Co. (demo advertiser)", category: "entertainment", listings: [
    { slug: "entertainment-books", name: "Demo Reads Co. books and audiobooks", description: "Entertainment: books, audiobooks, podcasts, films and TV series recommendations; reading lists and book club picks.", tags: ["entertainment", "books", "audiobooks", "reading", "films", "podcasts"] } ] },
  { id: "adv:demo-careers", name: "Demo Careers Co. (demo advertiser)", category: "careers", listings: [
    { slug: "careers-cv-jobs", name: "Demo Careers Co. CV and job search", description: "Careers: CV and cover letter writing, job search, interview practice, career change advice and remote job listings.", tags: ["careers", "job", "jobs", "cv", "resume", "interview"] } ] },
];
export const DEMO_LANDING = new Map(DEMO_ADVERTISERS.flatMap(a => a.listings.map(l => [l.slug, { ...l, advertiser: a.name, category: a.category }] as const)));
