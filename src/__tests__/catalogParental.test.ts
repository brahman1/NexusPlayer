import { catalogParental } from '../storage/catalogParental';
jest.mock('expo-secure-store',()=>{const values=new Map<string,string>();return{getItemAsync:jest.fn(async(key:string)=>values.get(key)??null),setItemAsync:jest.fn(async(key:string,value:string)=>{values.set(key,value);})};});
describe('Catalog parental access',()=>{
  it('starts locked, validates the PIN and automatically locks after 15 minutes',async()=>{
    jest.useFakeTimers();try{
      expect(catalogParental.allowed()).toBe(false);await expect(catalogParental.configure('abc')).rejects.toThrow();
      await catalogParental.configure('1234');await expect(catalogParental.configure('4321')).rejects.toThrow();
      expect(await catalogParental.unlock('0000')).toBe(false);expect(await catalogParental.unlock('1234')).toBe(true);expect(catalogParental.allowed()).toBe(true);
      jest.advanceTimersByTime(15*60_000);expect(catalogParental.allowed()).toBe(false);
      for(let i=0;i<5;i++)await catalogParental.unlock('0000');expect(await catalogParental.unlock('1234')).toBe(false);
      jest.advanceTimersByTime(60_000);expect(await catalogParental.unlock('1234')).toBe(true);catalogParental.lock();expect(catalogParental.allowed()).toBe(false);
    }finally{jest.clearAllTimers();jest.useRealTimers();}
  });
});
