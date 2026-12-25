// Fictional teams and players, so no real person is ever given invented statistics.
import type { MatchInfo } from '../shared/types.ts';

export const SEED_MATCHES: MatchInfo[] = [
  {
    id: 'demo', title: 'Mumbai Meteors v Chennai Comets', venue: 'Marine Drive Oval, Mumbai', overs: 20, status: 'live',
    teams: [
      { name: 'Mumbai Meteors', short: 'MUM', players: ['Aarav Kulkarni', 'Dev Shinde', 'Kabir Rane', 'Yash Patil', 'Rohan Gokhale', 'Ishaan More', 'Neel Sawant', 'Omkar Jadhav', 'Tejas Bhosale', 'Vihaan Desai', 'Samar Naik'] },
      { name: 'Chennai Comets', short: 'CHE', players: ['Karthik Raman', 'Arjun Selvan', 'Pranav Iyer', 'Surya Balan', 'Dinesh Mani', 'Vikram Anand', 'Ashwath Kumaran', 'Hari Prakash', 'Gokul Nathan', 'Madhav Sridhar', 'Bala Murugan'] },
    ],
  },
  {
    id: 'delhi-kolkata', title: 'Delhi Dynamos v Kolkata Tigers', venue: 'Yamuna Park, Delhi', overs: 5, status: 'upcoming',
    teams: [
      { name: 'Delhi Dynamos', short: 'DEL', players: ['Aditya Chauhan', 'Manav Bedi', 'Kunal Tyagi', 'Harsh Solanki', 'Nikhil Rawat', 'Sahil Dagar', 'Parth Malik', 'Lakshya Arora', 'Gaurav Negi', 'Tushar Bisht', 'Ayaan Khanna'] },
      { name: 'Kolkata Tigers', short: 'KOL', players: ['Anirban Sen', 'Rishav Ghosh', 'Soham Dutta', 'Arko Mitra', 'Debjit Roy', 'Subho Pal', 'Ritwik Bose', 'Sayan Kar', 'Pritam Nandi', 'Joydeep Saha', 'Imon Lahiri'] },
    ],
  },
];
