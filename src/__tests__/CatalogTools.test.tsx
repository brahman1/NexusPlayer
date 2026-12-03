import { fireEvent,render } from '@testing-library/react-native';
import { CatalogTools } from '../components/CatalogTools';
import { initializeAppLanguage } from '../i18n';
import { aggregationRepository } from '../repositories/AggregationRepository';
jest.mock('@expo/vector-icons/Ionicons',()=>({__esModule:true,default:()=>null}));
jest.mock('../components/LiveCatalogUI',()=>({LiveModal:({children}:{children:React.ReactNode})=>jest.requireActual('react').createElement(jest.requireActual('react-native').View,null,children)}));
jest.mock('../repositories/AggregationRepository',()=>({aggregationRepository:{toolsData:jest.fn().mockResolvedValue({categories:[{id:'action',name:'Action',hidden:0,mergedInto:null}],years:[{value:2023}],countries:[{value:'FR'}],languages:[{value:'ar'}],qualities:[{value:'4k'}],sources:[{id:'provider',name:'My source'}],status:'ready'})}}));
jest.mock('../storage/catalogParental',()=>({catalogParental:{configured:async()=>false}}));
afterEach(()=>initializeAppLanguage('fr'));
it.each(['fr','en'] as const)('combines independent genre, audio language, country, quality and source filters (%s)',async language=>{
  initializeAppLanguage(language);const apply=jest.fn(),close=jest.fn();
  const screen=await render(<CatalogTools kind="movie" onApply={apply} onClose={close}/>);
  for(const label of ['Action','2023','France',language==='fr'?'Arabe':'Arabic','4K','My source'])await fireEvent.press(screen.getByLabelText(label));
  await fireEvent.press(screen.getByLabelText(language==='fr'?'Afficher les titres':'Show titles'));
  expect(apply).toHaveBeenCalledWith(expect.objectContaining({categoryId:'action',year:2023,country:'FR',language:'ar',quality:'4k',sourceId:'provider'}));expect(close).toHaveBeenCalled();
  expect(aggregationRepository.toolsData).toHaveBeenCalledWith('movie',language);await screen.unmount();
});
