import { fireEvent,render } from '@testing-library/react-native';
import { CatalogTools } from '../components/CatalogTools';
import { initializeAppLanguage } from '../i18n';
import { aggregationRepository } from '../repositories/AggregationRepository';
import { showToast } from '../components/Toast';
jest.mock('@expo/vector-icons/Ionicons',()=>({__esModule:true,default:()=>null}));
jest.mock('../components/LiveCatalogUI',()=>({LiveModal:({children}:{children:React.ReactNode})=>jest.requireActual('react').createElement(jest.requireActual('react-native').View,null,children)}));
jest.mock('../repositories/AggregationRepository',()=>({aggregationRepository:{toolsData:jest.fn().mockResolvedValue({categories:[{id:'action',name:'Action',hidden:0,mergedInto:null}],years:[{value:2023}],countries:[{value:'FR'}],languages:[{value:'ar'}],qualities:[{value:'4k'}],sources:[{id:'provider',name:'My source'}],status:'ready'}),category:jest.fn().mockResolvedValue(undefined)}}));
jest.mock('../components/Toast',()=>({showToast:jest.fn()}));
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

it('asks in the app before merging two categories, then merges', async () => {
  const screen = await render(<CatalogTools kind="movie" onApply={jest.fn()} onClose={jest.fn()} />);
  await fireEvent.press(screen.getByLabelText('Catégories'));
  const chips = screen.getAllByLabelText('Action');
  await fireEvent.press(chips[chips.length - 1]!);
  await fireEvent.press(screen.getByLabelText('Fusionner les catégories'));
  expect(screen.getByText('Fusionner ces catégories ?')).toBeTruthy();
  expect(aggregationRepository.category).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByLabelText('Fusionner'));
  expect(aggregationRepository.category).toHaveBeenCalledWith('merge', 'other', 'action');
  expect(showToast).toHaveBeenCalledWith('Catégories fusionnées');
  await screen.unmount();
});
