import {marineElectronicsCatalog} from '../lib/trip-features/marine-electronics.mjs';

// Synthetic choices, including unlisted equipment and a port in each state.
export const anglerFeatures={
  boat:{brand:'Fixture Boats',model:'Coastal 27'},
  rods:[{brand:'Fixture Rods'},{brand:'Fixture Rods',model:'Bay 8'}],
  reels:[{brand:'Fixture Reels',model:'R100'},{brand:'Second Reel'}],
  ports:[{state:'OR',name:'Fixture Harbor'},{state:'WA',name:'Fixture Harbor'}],
  filleting:{status:'included'},bagging:{status:'extra',fee:{cents:0,basis:'per_fish'}},
  price:{cents:12950,basis:'per_person'},limitReached:'unsure',
};

export const anglerEquipmentFeatures={
  ...anglerFeatures,
  boatLengthFt:27.4,beginnerFriendly:false,electronicsIds:[marineElectronicsCatalog[0].id],
};
