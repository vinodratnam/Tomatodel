import { Prisma, PrismaClient, UserRole } from '@prisma/client';
import 'dotenv/config';
import { hashPassword } from '../src/modules/auth/password';

const prisma = new PrismaClient();

// Development-only password for seeded restaurant demo accounts.
// Override via SEED_DEMO_PASSWORD if needed; never use in production.
const SEED_PASSWORD = process.env.SEED_DEMO_PASSWORD || 'TomatoSeed123!';

interface SeedMenuItem {
  name: string;
  description: string;
  price: string;
  imageUrl: string;
  isAvailable: boolean;
}

interface SeedRestaurant {
  slug: string;
  email: string;
  name: string;
  lat: number;
  lng: number;
  area: string;
  cuisine: string;
  coverImageUrl: string;
  logoImageUrl: string;
  menuItems: SeedMenuItem[];
}

const SEED_RESTAURANTS: SeedRestaurant[] = [
  {
    slug: 'bawarchi-heritage',
    email: 'seed.bawarchi@tomato.local',
    name: 'Bawarchi Heritage',
    lat: 17.4062,
    lng: 78.497,
    area: 'RTC Cross Roads',
    cuisine: 'Biryani',
    coverImageUrl: '/images/biryani-cover.jpg',
    logoImageUrl: '/images/biryani-cover.jpg',
    menuItems: [
      {
        name: 'Hyderabadi Chicken Dum Biryani',
        description: 'Long-grain saffron basmati slow-cooked with spiced chicken, mint, and caramelized onions.',
        price: '289.00',
        imageUrl: '/images/biryani-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Zafrani Mutton Biryani',
        description: 'Tender bone-in mutton layered with fragrant ghee rice, served with raita and salan.',
        price: '369.00',
        imageUrl: '/images/biryani-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Paneer 65',
        description: 'Crispy fried cottage cheese tossed in fiery curry-leaf and green-chilli tempering.',
        price: '219.00',
        imageUrl: '/images/tandoor-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Mirchi Ka Salan',
        description: 'Traditional Hyderabadi peanut, sesame, and tamarind gravy with green chillies.',
        price: '129.00',
        imageUrl: '/images/thali-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Double Ka Meetha',
        description: 'Warm saffron bread pudding soaked in cardamom milk syrup and topped with pistachios.',
        price: '149.00',
        imageUrl: '/images/sweets-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Chicken 65 (Sold Out)',
        description: 'Classic crispy boneless chicken bites spiced with ginger, garlic, and red chillies.',
        price: '249.00',
        imageUrl: '/images/tandoor-cover.jpg',
        isAvailable: false,
      },
    ],
  },
  {
    slug: 'chutneys-banjara',
    email: 'seed.chutneys@tomato.local',
    name: 'Chutneys Banjara',
    lat: 17.4156,
    lng: 78.4347,
    area: 'Banjara Hills',
    cuisine: 'South Indian',
    coverImageUrl: '/images/dosa-cover.jpg',
    logoImageUrl: '/images/dosa-cover.jpg',
    menuItems: [
      {
        name: 'Ghee Masala Dosa',
        description: 'Crisp golden crepe roasted in pure ghee with spiced potato masala and three chutneys.',
        price: '149.00',
        imageUrl: '/images/dosa-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Steamed Idli Sambar',
        description: 'Fluffy rice-lentil cakes served piping hot with aromatic vegetable sambar and coconut chutney.',
        price: '99.00',
        imageUrl: '/images/dosa-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Medu Vada',
        description: 'Crunchy savory lentil doughnuts seasoned with cracked pepper and curry leaves.',
        price: '109.00',
        imageUrl: '/images/dosa-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Pesarattu Upma',
        description: 'Protein-rich Andhra green moong dosa stuffed with savory ginger-cashew upma.',
        price: '169.00',
        imageUrl: '/images/dosa-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'South Indian Filter Coffee',
        description: 'Frothy brass-tumbler decoction coffee brewed fresh with chicory and warm milk.',
        price: '79.00',
        imageUrl: '/images/sweets-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Onion Rava Dosa',
        description: 'Lacy semolina crepe studded with caramelized onions, green chillies, and cumin.',
        price: '159.00',
        imageUrl: '/images/dosa-cover.jpg',
        isAvailable: false,
      },
    ],
  },
  {
    slug: 'deccan-tandoor',
    email: 'seed.deccantandoor@tomato.local',
    name: 'Deccan Tandoor House',
    lat: 17.4326,
    lng: 78.4071,
    area: 'Jubilee Hills',
    cuisine: 'North Indian',
    coverImageUrl: '/images/tandoor-cover.jpg',
    logoImageUrl: '/images/tandoor-cover.jpg',
    menuItems: [
      {
        name: 'Butter Chicken',
        description: 'Char-grilled chicken simmered in velvety tomato, butter, and kasuri methi gravy.',
        price: '319.00',
        imageUrl: '/images/tandoor-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Paneer Tikka',
        description: 'Marinated cottage cheese cubes charred in a clay tandoor with bell peppers and onion.',
        price: '259.00',
        imageUrl: '/images/tandoor-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Garlic Butter Naan',
        description: 'Flaky leavened tandoori flatbread brushed with roasted garlic and melted butter.',
        price: '69.00',
        imageUrl: '/images/tandoor-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Dal Makhani',
        description: 'Black lentils slow-simmered overnight with cream, ginger, and smoky charcoal aroma.',
        price: '239.00',
        imageUrl: '/images/thali-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Tandoori Chicken (Half)',
        description: 'Classic bone-in chicken marinated in hung curd and Kashmiri chilli, roasted to perfection.',
        price: '349.00',
        imageUrl: '/images/tandoor-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Malai Kofta',
        description: 'Soft paneer-potato dumplings in a delicate cashew and saffron cream curry.',
        price: '279.00',
        imageUrl: '/images/thali-cover.jpg',
        isAvailable: false,
      },
    ],
  },
  {
    slug: 'madhapur-wok',
    email: 'seed.madhapurwok@tomato.local',
    name: 'Madhapur Wok Express',
    lat: 17.4485,
    lng: 78.3908,
    area: 'Madhapur',
    cuisine: 'Chinese',
    coverImageUrl: '/images/wok-cover.jpg',
    logoImageUrl: '/images/wok-cover.jpg',
    menuItems: [
      {
        name: 'Veg Hakka Noodles',
        description: 'Wok-tossed noodles with crisp bell peppers, cabbage, carrots, and light soy.',
        price: '189.00',
        imageUrl: '/images/wok-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Chilli Paneer',
        description: 'Golden paneer cubes glazed in garlicky soy-chilli sauce with spring onions.',
        price: '229.00',
        imageUrl: '/images/wok-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Chicken Manchurian',
        description: 'Juicy chicken dumplings tossed in tangy ginger-garlic soy sauce.',
        price: '259.00',
        imageUrl: '/images/wok-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Schezwan Fried Rice',
        description: 'Smoky jasmine rice stir-fried with spicy house-made Schezwan chilli oil.',
        price: '199.00',
        imageUrl: '/images/wok-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Hot & Sour Soup',
        description: 'Warming peppery broth loaded with tofu, mushrooms, and shredded vegetables.',
        price: '139.00',
        imageUrl: '/images/wok-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Crispy Spring Rolls',
        description: 'Golden pastry rolls stuffed with seasoned glass noodles and crunchy veggies.',
        price: '169.00',
        imageUrl: '/images/wok-cover.jpg',
        isAvailable: false,
      },
    ],
  },
  {
    slug: 'gachibowli-spice-route',
    email: 'seed.spiceroute@tomato.local',
    name: 'Gachibowli Spice Route',
    lat: 17.4401,
    lng: 78.3489,
    area: 'Gachibowli',
    cuisine: 'North Indian',
    coverImageUrl: '/images/thali-cover.jpg',
    logoImageUrl: '/images/thali-cover.jpg',
    menuItems: [
      {
        name: 'Hyderabadi Veg Thali',
        description: 'Wholesome platter with dal, palak paneer, jeera rice, rotis, papad, and sweet.',
        price: '269.00',
        imageUrl: '/images/thali-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Chicken Tikka Masala',
        description: 'Smoky tandoori chicken morsels in a rich spiced onion-tomato masala.',
        price: '309.00',
        imageUrl: '/images/thali-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Palak Paneer',
        description: 'Creamy spinach puree cooked gently with garlic, cumin, and fresh paneer cubes.',
        price: '249.00',
        imageUrl: '/images/thali-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Jeera Basmati Rice',
        description: 'Fluffy steamed basmati rice tempered with toasted cumin seeds and ghee.',
        price: '149.00',
        imageUrl: '/images/biryani-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Mushroom Masala',
        description: 'Button mushrooms sautéed in caramelized onion, tomato, and roasted coriander gravy.',
        price: '239.00',
        imageUrl: '/images/thali-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Warm Gulab Jamun',
        description: 'Two soft milk-solid dumplings steeped in rose-cardamom sugar syrup.',
        price: '99.00',
        imageUrl: '/images/sweets-cover.jpg',
        isAvailable: false,
      },
    ],
  },
  {
    slug: 'charminar-haleem',
    email: 'seed.charminar@tomato.local',
    name: 'Charminar Haleem & Rolls',
    lat: 17.3616,
    lng: 78.4747,
    area: 'Charminar',
    cuisine: 'Haleem & Rolls',
    coverImageUrl: '/images/haleem-cover.jpg',
    logoImageUrl: '/images/haleem-cover.jpg',
    menuItems: [
      {
        name: 'Hyderabadi Mutton Haleem',
        description: 'Slow-pounded wheat, lentils, and mutton finished with pure ghee, fried onions, and cashews.',
        price: '279.00',
        imageUrl: '/images/haleem-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Chicken Kathi Roll',
        description: 'Flaky paratha wrapped around spiced chicken tikka, mint chutney, and pickled onions.',
        price: '179.00',
        imageUrl: '/images/haleem-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Paneer Tikka Roll',
        description: 'Charred paneer, crisp peppers, and tangy green chutney rolled in warm paratha.',
        price: '159.00',
        imageUrl: '/images/haleem-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Double Egg Roll',
        description: 'Golden egg-coated lachha paratha filled with onions, green chillies, and chaat masala.',
        price: '119.00',
        imageUrl: '/images/haleem-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Osmania Biscuits (6 pcs)',
        description: 'Iconic sweet-and-salt Old City tea biscuits baked golden and crumbly.',
        price: '89.00',
        imageUrl: '/images/sweets-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Irani Dum Chai',
        description: 'Rich slow-reduced milk tea infused with green cardamom, served hot.',
        price: '49.00',
        imageUrl: '/images/sweets-cover.jpg',
        isAvailable: false,
      },
    ],
  },
  {
    slug: 'kondapur-oven',
    email: 'seed.kondapuroven@tomato.local',
    name: 'Kondapur Oven & Crust',
    lat: 17.46,
    lng: 78.3568,
    area: 'Kondapur',
    cuisine: 'Pizza',
    coverImageUrl: '/images/pizza-cover.jpg',
    logoImageUrl: '/images/pizza-cover.jpg',
    menuItems: [
      {
        name: 'Margherita Pizza',
        description: 'Wood-fired crust topped with San Marzano tomato sauce, fresh mozzarella, and sweet basil.',
        price: '299.00',
        imageUrl: '/images/pizza-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Paneer Tikka Pizza',
        description: 'Smoky marinated paneer, red onions, bell peppers, and melted mozzarella.',
        price: '349.00',
        imageUrl: '/images/pizza-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Farmhouse Veggie Pizza',
        description: 'Loaded with mushrooms, sweet corn, olives, jalapenos, and crisp capsicum.',
        price: '329.00',
        imageUrl: '/images/pizza-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Garlic Breadsticks',
        description: 'Freshly baked herb-garlic dough sticks served with warm tomato marinara dip.',
        price: '149.00',
        imageUrl: '/images/pizza-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Penne Arrabiata',
        description: 'Al dente penne tossed in spicy roasted garlic tomato sauce with olives and parsley.',
        price: '259.00',
        imageUrl: '/images/pizza-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Creamy Alfredo Pasta',
        description: 'Rich parmesan and roasted-garlic cream sauce with broccoli and penne.',
        price: '279.00',
        imageUrl: '/images/pizza-cover.jpg',
        isAvailable: false,
      },
    ],
  },
  {
    slug: 'hitec-bowl',
    email: 'seed.hitecbowl@tomato.local',
    name: 'Hitec Bowl Company',
    lat: 17.4435,
    lng: 78.3772,
    area: 'HITEC City',
    cuisine: 'Healthy Bowls',
    coverImageUrl: '/images/bowl-cover.jpg',
    logoImageUrl: '/images/bowl-cover.jpg',
    menuItems: [
      {
        name: 'Grilled Chicken Quinoa Bowl',
        description: 'Herb-grilled chicken breast, fluffy quinoa, roasted veggies, avocado, and mint yogurt.',
        price: '299.00',
        imageUrl: '/images/bowl-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Paneer Protein Bowl',
        description: 'Spiced paneer cubes over brown rice with charred broccoli, corn, and tahini drizzle.',
        price: '269.00',
        imageUrl: '/images/bowl-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Sprouts Chaat Salad',
        description: 'Crunchy moong sprouts tossed with cucumber, pomegranate, tomato, and lime.',
        price: '179.00',
        imageUrl: '/images/bowl-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Quinoa Khichdi Bowl',
        description: 'Comforting turmeric-lentil quinoa khichdi served with cooling cucumber raita.',
        price: '229.00',
        imageUrl: '/images/bowl-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Fresh Mango Lassi',
        description: 'Thick chilled yogurt blended with Alphonso mango pulp and a pinch of cardamom.',
        price: '129.00',
        imageUrl: '/images/sweets-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Mixed Berry Smoothie',
        description: 'Antioxidant blend of strawberries, blueberries, banana, and Greek yogurt.',
        price: '169.00',
        imageUrl: '/images/bowl-cover.jpg',
        isAvailable: false,
      },
    ],
  },
  {
    slug: 'begumpet-burger',
    email: 'seed.begumpetburger@tomato.local',
    name: 'Begumpet Burger Club',
    lat: 17.4447,
    lng: 78.4628,
    area: 'Begumpet',
    cuisine: 'Burgers',
    coverImageUrl: '/images/burger-cover.jpg',
    logoImageUrl: '/images/burger-cover.jpg',
    menuItems: [
      {
        name: 'Crispy Chicken Burger',
        description: 'Crunchy buttermilk chicken fillet with melted cheddar, lettuce, and smoky mayo on brioche.',
        price: '219.00',
        imageUrl: '/images/burger-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Classic Veg Burger',
        description: 'Herb-crusted veggie patty with tomato, crisp lettuce, and house burger sauce.',
        price: '159.00',
        imageUrl: '/images/burger-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Peri Peri Fries',
        description: 'Golden double-fried potato fries dusted in bold African peri-peri seasoning.',
        price: '119.00',
        imageUrl: '/images/burger-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Paneer Crunch Burger',
        description: 'Spiced crispy paneer slab layered with jalapeño slaw and melted cheese slice.',
        price: '199.00',
        imageUrl: '/images/burger-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Belgian Chocolate Shake',
        description: 'Rich thick milkshake blended with dark cocoa and vanilla ice cream.',
        price: '149.00',
        imageUrl: '/images/burger-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Classic Cold Coffee',
        description: 'Chilled espresso whipped creamy with milk and caramel drizzle.',
        price: '129.00',
        imageUrl: '/images/sweets-cover.jpg',
        isAvailable: false,
      },
    ],
  },
  {
    slug: 'secunderabad-sweet-chai',
    email: 'seed.sweetchai@tomato.local',
    name: 'Secunderabad Sweet & Chai',
    lat: 17.4399,
    lng: 78.4983,
    area: 'Secunderabad',
    cuisine: 'Sweets & Chai',
    coverImageUrl: '/images/sweets-cover.jpg',
    logoImageUrl: '/images/sweets-cover.jpg',
    menuItems: [
      {
        name: 'Gulab Jamun Bowl (4 pcs)',
        description: 'Warm melt-in-the-mouth khoya dumplings soaked in aromatic rose syrup.',
        price: '129.00',
        imageUrl: '/images/sweets-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Royal Saffron Rasmalai',
        description: 'Soft cottage cheese discs steeped in chilled saffron-pistachio milk.',
        price: '159.00',
        imageUrl: '/images/sweets-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Masala Chai Flask',
        description: 'Serves 2–3 cups of freshly brewed ginger, cardamom, and clove spiced tea.',
        price: '139.00',
        imageUrl: '/images/sweets-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Punjabi Samosa Platter',
        description: 'Three flaky pastry samosas filled with spiced potatoes and peas, with chutneys.',
        price: '109.00',
        imageUrl: '/images/dosa-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Kulfi Falooda',
        description: 'Malai kulfi layered with rose syrup, sweet basil seeds, and chilled vermicelli.',
        price: '169.00',
        imageUrl: '/images/sweets-cover.jpg',
        isAvailable: true,
      },
      {
        name: 'Crispy Jalebi',
        description: 'Golden spiral fritters soaked in warm saffron sugar syrup.',
        price: '99.00',
        imageUrl: '/images/sweets-cover.jpg',
        isAvailable: false,
      },
    ],
  },
];

async function main() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to run development seed script in NODE_ENV=production');
  }

  const passwordHash = await hashPassword(SEED_PASSWORD);
  let restaurantsCreated = 0;
  let restaurantsUpdated = 0;
  let itemsCreated = 0;
  let itemsUpdated = 0;

  for (const spec of SEED_RESTAURANTS) {
    let user = await prisma.user.findUnique({
      where: { email: spec.email },
      include: { restaurant: true },
    });

    if (!user) {
      user = await prisma.user.create({
        data: {
          email: spec.email,
          passwordHash,
          role: UserRole.RESTAURANT,
          restaurant: {
            create: {
              name: spec.name,
              lat: spec.lat,
              lng: spec.lng,
              area: spec.area,
              cuisine: spec.cuisine,
              coverImageUrl: spec.coverImageUrl,
              logoImageUrl: spec.logoImageUrl,
            },
          },
        },
        include: { restaurant: true },
      });
      restaurantsCreated += 1;
    } else if (user.restaurant) {
      await prisma.restaurant.update({
        where: { id: user.restaurant.id },
        data: {
          name: spec.name,
          lat: spec.lat,
          lng: spec.lng,
          area: spec.area,
          cuisine: spec.cuisine,
          coverImageUrl: spec.coverImageUrl,
          logoImageUrl: spec.logoImageUrl,
        },
      });
      restaurantsUpdated += 1;
    } else {
      await prisma.restaurant.create({
        data: {
          userId: user.id,
          name: spec.name,
          lat: spec.lat,
          lng: spec.lng,
          area: spec.area,
          cuisine: spec.cuisine,
          coverImageUrl: spec.coverImageUrl,
          logoImageUrl: spec.logoImageUrl,
        },
      });
      restaurantsCreated += 1;
      user = await prisma.user.findUnique({
        where: { id: user.id },
        include: { restaurant: true },
      });
    }

    const restaurantId = user!.restaurant!.id;

    for (const item of spec.menuItems) {
      const existing = await prisma.menuItem.findFirst({
        where: { restaurantId, name: item.name },
      });

      if (!existing) {
        await prisma.menuItem.create({
          data: {
            restaurantId,
            name: item.name,
            description: item.description,
            price: new Prisma.Decimal(item.price),
            imageUrl: item.imageUrl,
            isAvailable: item.isAvailable,
          },
        });
        itemsCreated += 1;
      } else {
        await prisma.menuItem.update({
          where: { id: existing.id },
          data: {
            description: item.description,
            price: new Prisma.Decimal(item.price),
            imageUrl: item.imageUrl,
            isAvailable: item.isAvailable,
          },
        });
        itemsUpdated += 1;
      }
    }
  }

  console.log(
    JSON.stringify(
      {
        seeded: true,
        restaurantsCreated,
        restaurantsUpdated,
        itemsCreated,
        itemsUpdated,
        demoPasswordEnv: process.env.SEED_DEMO_PASSWORD ? 'custom' : 'TomatoSeed123!',
      },
      null,
      2
    )
  );
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
